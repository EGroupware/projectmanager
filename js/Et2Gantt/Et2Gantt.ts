/**
 * EGroupware - ProjectManager - gantt chart
 *
 * @license https://opensource.org/licenses/gpl-license.php GPL - GNU General Public License
 * @package projectmanager
 * @link https://www.egroupware.org
 * @author Nathan Gray
 */

import "../../../vendor/npm-asset/dhtmlx-gantt/codebase/dhtmlxgantt.js";
import "../../../vendor/npm-asset/dhtmlx-gantt/codebase/ext/dhtmlxgantt_marker.js";
import {css, html, LitElement, PropertyValues} from "lit";
import {customElement} from "lit/decorators/custom-element.js";
import {property} from "lit/decorators/property.js";
import {Et2InputWidget} from "../../../api/js/etemplate/Et2InputWidget/Et2InputWidget";
import {et2_IInput} from "../../../api/js/etemplate/et2_core_interfaces";
import {Et2Dialog} from "../../../api/js/etemplate/Et2Dialog/Et2Dialog";
import {egw_getAppObjectManager} from "../../../api/js/egw_action/egw_action";
import {EgwActionObject} from "../../../api/js/egw_action/EgwActionObject";
import {EgwEt2WidgetObject} from "../../../api/js/egw_action/EgwEt2WidgetObject";
import {EGW_AO_FLAG_IS_CONTAINER} from "../../../api/js/egw_action/egw_action_constants";
import {escapeHtml, ganttZoomConfig, setupGanttGlobals} from "./Et2GanttGlobals";
import {filterDay, filterDayEnd, GanttFilter, taskMatchesFilters} from "./Et2GanttFilter";
import {createGanttTaskAOI} from "./Et2GanttTaskAOI";
import {Et2GanttResizeController} from "./Et2GanttResizeController";

/**
 * A column of the grid (left) part of the chart.
 *
 * Besides dhtmlx-gantt's own column options, `widget` names an et2 widget (eg. `date-time`) that renders the value
 * read-only, and `hide` leaves the column out.
 *
 * @see https://docs.dhtmlx.com/gantt/api__gantt_columns_config.html
 */
export interface GanttColumn
{
	name : string;
	label? : string;
	width? : number | string;
	hide? : boolean;
	widget? : string;
	template? : (task : any) => string;

	/** Width as configured, before the chart resized the column to fit */
	_width? : number | string;

	[option : string] : any;
}

/** The chart that owns the global `gantt` object in this window, see Et2Gantt */
let liveChart : Et2Gantt | null = null;

/** Width of the "add" column, whose header opens the column selection */
const ADD_COLUMN_WIDTH = 26;

/**
 * @summary Project gantt chart, wrapping dhtmlx-gantt
 *
 * Shows projects, their elements and milestones as bars on a time scale, with the dependencies between them.  Tasks
 * can be moved, resized, have their progress dragged and be linked; every change is sent to the `ajax_update`
 * menuaction.  Projects without their elements loaded fetch them from the `autoload` menuaction when opened.
 *
 * Child input widgets in the `header` slot are live filters on the loaded tasks.  A task shows only if every filter
 * with a value matches the task field with the filter's id.  When the field or the filter value is a list, any
 * common entry is a match.  `start_date` and `end_date` are an inclusive date range and also set the range the
 * chart shows.
 *
 * The chart is drawn by the global `gantt` object, so there can be only one live chart per window.  A second
 * chart connected while one is live logs an error and stays empty.  The chart is rendered in the element's light
 * DOM, as dhtmlx-gantt 6 can not work inside a shadow root.
 *
 * Context menu and double-click run the widget's actions on the clicked task.  Actions without their own handler
 * submit the template with `{action, selected}` as this widget's value.
 *
 * @slot header - Filter inputs
 * @slot - The chart.  The element adds its own chart node here, nothing else belongs in it.
 *
 * @event refresh - After refresh() was asked to update tasks, `detail: {ids, type}`
 *
 * @csspart header - Container of the filters
 * @csspart chart - Container of the chart
 *
 * @see https://docs.dhtmlx.com/gantt/
 */
@customElement("projectmanager-gantt")
export class Et2Gantt extends Et2InputWidget(LitElement)
{
	static get styles()
	{
		return [
			...super.styles,
			css`
				:host {
					display: flex;
					flex-direction: column;
					flex: 1 1 auto;
					min-height: 0;
				}

				.gantt__header {
					display: flex;
					flex-wrap: wrap;
					align-items: center;
					gap: var(--sl-spacing-x-small) var(--sl-spacing-large);
				}

				.gantt__chart {
					position: relative;
					flex: 1 1 auto;
					min-height: 0;
				}
			`
		];
	}

	/**
	 * Menuaction to fetch the elements of a project with, called with the task id, the template's values and the
	 * task's parent.  It has to return data in the format set_value() takes.
	 */
	@property({type: String})
	autoload : string = "";

	/**
	 * Menuaction called when the user changes a task or a link, with the changed task (or link), the mode of the
	 * change (`move`, `resize`, `progress`, `link`) and the template's values.  For a new link it returns the
	 * link's id.
	 */
	@property({type: String, attribute: "ajax_update"})
	ajaxUpdate : string = "";

	/**
	 * Zoom level passed back in the value
	 */
	@property({type: Number})
	zoom : number;

	/**
	 * Configuration the chart starts from, on top of dhtmlx-gantt's defaults
	 */
	protected ganttConfig : any = {
		// Gantt takes a different format of date format, all the placeholders are prefixed with '%'
		api_date: '%Y-%n-%d %H:%i:%s',
		date_format: '%Y-%n-%d %H:%i:%s',
		time_picker: '%Y-%n-%d %H:%i:%s',

		// Duration is a unitless field.  This is the unit.
		duration_unit: 'minute',
		duration_step: 1,

		show_progress: true,
		order_branch: false,
		min_column_width: 30,
		min_grid_column_width: 30,
		grid_width: 300,
		task_height: 25,
		// Date rounding happens either way, but this way it rounds to the displayed grid resolution
		// Also avoids a potential infinite loop thanks to how the dates are rounded with false
		round_dnd_dates: false,
		// Round resolution
		time_step: parseInt('' + this.egw().preference('interval', 'calendar')) || 15,
		min_duration: 60 * 1000, // 1 minute in ms

		columns: [],
		autofit: true
	};

	/** The global chart, while this element owns it */
	private _gantt : GanttStatic | null = null;

	/** Ids of the chart events this element attached, detached again when it releases the chart */
	private _ganttEventIds : string[] = [];

	/** Node the chart is drawn into, a light DOM child */
	private readonly _chartNode : HTMLDivElement;

	private _columns : GanttColumn[] = [];
	private _durationUnit : string = "minute";

	/** Action chosen by the user, `{action, selected}` */
	private _actionValue : { action : string, selected : string[] } | null = null;

	/** Chart state as loaded, to fall back to when the user clears a date filter */
	private _storedState : any = null;

	/** Filters for one round of task display, see _currentFilters() */
	private _filterCache : GanttFilter[] | null = null;

	private _columnDialog : Et2Dialog | null = null;

	protected _resizeController = new Et2GanttResizeController(this, () => this._handleResize());

	constructor()
	{
		super();
		this._chartNode = document.createElement("div");
		this._chartNode.className = "et2-gantt__chart";
		this._chartNode.style.width = "100%";
		this._chartNode.style.height = "100%";

		this._handleScaleClick = this._handleScaleClick.bind(this);
		this._handleFilterChange = this._handleFilterChange.bind(this);
		this._chartNode.addEventListener("click", this._handleScaleClick);

		this.columns = [{
			name: "text", label: this.egw().lang('Title'), tree: true, width: '*',
			template: (task) => escapeHtml(task.text)
		}];
	}

	connectedCallback()
	{
		super.connectedCallback();
		this.addEventListener("change", this._handleFilterChange);
		if(this._chartNode.parentNode !== this)
		{
			this.append(this._chartNode);
		}
		this.updateComplete.then(() =>
		{
			if(this.isConnected)
			{
				this._initChart();
			}
		});
	}

	disconnectedCallback()
	{
		super.disconnectedCallback();
		this.removeEventListener("change", this._handleFilterChange);
		this._destroyChart();
	}

	/**
	 * Filters are our children, and their values are in our namespace
	 */
	_createNamespace() : boolean
	{
		return true;
	}

	/**
	 * The global chart, while this element shows it
	 */
	get gantt() : GanttStatic | null
	{
		return this._gantt;
	}

	/**
	 * Columns for the grid (left) part of the chart
	 *
	 * @see GanttColumn
	 */
	@property({type: Array, noAccessor: true})
	set columns(columns : GanttColumn[])
	{
		this.set_columns(columns);
	}

	get columns() : GanttColumn[]
	{
		return this._columns;
	}

	/**
	 * Unit of task durations: minute, hour, day, week, month or year
	 */
	@property({type: String, attribute: "duration_unit", noAccessor: true})
	set durationUnit(unit : string)
	{
		this.set_duration_unit(unit);
	}

	get durationUnit() : string
	{
		return this._durationUnit;
	}

	/**
	 * Loading a value loads the chart, see set_value().  Reading it gives what is submitted, see getValue().
	 */
	@property({type: Object, noAccessor: true})
	// @ts-ignore Et2InputWidget declares value as a field
	set value(value : any)
	{
		this.set_value(value);
	}

	get value() : any
	{
		return this.getValue();
	}

	/**
	 * Initialise the global chart in our chart node, unless another chart has it
	 */
	private _initChart()
	{
		if(this._gantt)
		{
			return;
		}
		if(liveChart && liveChart !== this && liveChart.isConnected)
		{
			this.egw().debug("error", "There can be only one gantt chart per window, this one stays empty", this);
			return;
		}
		setupGanttGlobals();

		const config = {...gantt.config, ...this.ganttConfig};

		// Set initial values for start and end, if those filters exist
		const start_date = <any>this.getWidgetById('start_date');
		const end_date = <any>this.getWidgetById('end_date');
		if(start_date)
		{
			config.start_date = start_date.getValue() ? filterDay(start_date.getValue()) : null;
		}
		if(end_date)
		{
			config.end_date = end_date.getValue() ? filterDay(end_date.getValue()) : null;
		}
		if(this._durationUnit)
		{
			config.duration_unit = this._durationUnit;
		}
		// A read-only chart does not let tasks or links be dragged at all
		config.readonly = !!this.readonly;

		liveChart = this;
		this._gantt = gantt;
		gantt.config = config;
		gantt.ext.zoom.init(ganttZoomConfig());
		gantt.init(this._chartNode);

		this._bindGanttEvents();
		this._handleResize();
	}

	/**
	 * Release the global chart
	 */
	private _destroyChart()
	{
		if(this._gantt)
		{
			// Unselect task before removing it, or we get errors later if it is accessed
			this._gantt.unselectTask();
			this._ganttEventIds.forEach(id => this._gantt.detachEvent(id));
			this._ganttEventIds = [];
			(<any>this._gantt)._onLinkIdChange = null;
			(<any>this._gantt)._onTaskIdChange = null;
			this._gantt.clearAll();
			this._gantt = null;
		}
		if(liveChart === this)
		{
			liveChart = null;
		}
	}

	private _handleResize()
	{
		this._set_grid_width();
		if(this._gantt && this._chartNode.offsetWidth > 0)
		{
			this._gantt.setSizes();
		}
	}

	/**
	 * Changes the units for duration
	 *
	 * @param {string} duration_unit One of minute, hour, day, week, month, year
	 */
	set_duration_unit(duration_unit : string)
	{
		const old = this._durationUnit;
		this._durationUnit = duration_unit;
		if(this._gantt && this._gantt.config.duration_unit != duration_unit)
		{
			this._gantt.config.duration_unit = duration_unit;
			// Clear the end date, or previous end date may break time scale
			this._gantt.config.end_date = null;
			this._gantt.refreshData();
		}
		this.requestUpdate("durationUnit", old);
	}

	/**
	 * Set the columns for the grid (left) part of the chart
	 *
	 * Each column renders its value with the et2 widget named in `widget`, if there is one.  A project's `pe_*`
	 * column falls back to the matching `pm_*` field.  An extra column at the end opens the column selection.
	 *
	 * @param {GanttColumn[]} columns
	 */
	set_columns(columns : GanttColumn[])
	{
		const old = this._columns;
		this._columns = columns = Array.isArray(columns) ? columns : Object.values(columns || {});

		const displayed_columns = [];
		let width = 0;
		for(const column of columns)
		{
			// Preserve original width, gantt will resize column to fit
			if(!column._width)
			{
				column._width = column.width;
			}
			column.width = column._width;
			if(!column.template)
			{
				column.template = (task) => this._columnValue(column, task);
			}

			// Actual hiding is available in the pro version of gantt chart
			if(!column.hide)
			{
				displayed_columns.push(column);
				width += parseInt("" + column._width) || 300;
			}
		}
		// Add in add column
		displayed_columns.push({
			name: 'add', width: ADD_COLUMN_WIDTH, min_width: ADD_COLUMN_WIDTH, max_width: ADD_COLUMN_WIDTH,
			_width: ADD_COLUMN_WIDTH
		});
		width += ADD_COLUMN_WIDTH;

		this.ganttConfig.columns = displayed_columns;
		this._set_grid_width(width);
		this.requestUpdate("columns", old);

		if(this._gantt)
		{
			this._gantt.config.columns = displayed_columns;
			this._gantt.render();
		}
	}

	/**
	 * HTML for one cell of the grid
	 */
	private _columnValue(column : GanttColumn, task : any) : string
	{
		let value = typeof task[column.name] == 'undefined' || task[column.name] == null ? '' : task[column.name];

		// No value, but there's a project title.  Try reading the project value.
		if(!value && column.name.indexOf('pe_') == 0 && task.pm_title)
		{
			const pm_col = column.name.replace('pe_', 'pm_');
			value = typeof task[pm_col] == 'undefined' || task[pm_col] == null ? '' : task[pm_col];
		}
		if(column.widget && typeof column.widget == 'string')
		{
			const tag = Et2Gantt.widgetTag(column.widget);
			value = typeof value.toJSON == "function" ? value.toJSON() : value.toString();
			value = "<" + tag + ' value="' + value.replace(/&/g, "&amp;").replace(/"/g, "&quot;") + '"></' + tag + ">";
		}
		return '<div class="gantt_column_' + column.name + '">' + value + '</div>';
	}

	/**
	 * Element name for a column's widget: its read-only variant if there is one
	 *
	 * @param {string} widget et2 widget name, with or without the et2- prefix
	 */
	static widgetTag(widget : string) : string
	{
		const name = customElements.get("et2-" + widget) ? "et2-" + widget : widget;
		return customElements.get(name + "_ro") ? name + "_ro" : name;
	}

	/**
	 * Load the chart
	 *
	 * ```
	 * {
	 *   data: [
	 *     {id: 1, text: "Project #1", start_date: "01-04-2013", duration: 18},
	 *     {id: 2, text: "Task #1", start_date: "02-04-2013", duration: 8, parent: 1}
	 *   ],
	 *   links: [
	 *     {id: 1, source: 1, target: 2, type: "1"}
	 *   ],
	 *   // Optional
	 *   zoom: 1-6, duration_unit: "minute", start_date: Date, end_date: Date
	 * }
	 * ```
	 * Tasks can carry any additional fields.  After loading, tasks are sorted by the user's preference, the zoom
	 * level fits the tasks' time span, and a "Today" marker is added.
	 *
	 * Before the chart is initialised this does nothing, the chart starts empty.
	 *
	 * @see https://docs.dhtmlx.com/gantt/desktop__loading.html
	 */
	set_value(value : any)
	{
		if(!this._gantt)
		{
			return false;
		}
		value = value || {};
		const gantt = this._gantt;

		// Unselect task before removing it, or we get errors later if it is accessed
		gantt.unselectTask();

		// Clear previous value
		gantt.clearAll();

		// Clear the end date, or previous end date may break time scale
		gantt.config.end_date = null;

		if(value.duration_unit)
		{
			this.set_duration_unit(value.duration_unit);
		}

		gantt.showCover();

		// Wait until zoom is done before continuing so timescales are done
		const zoom_wait = gantt.ext.zoom.attachEvent('onAfterZoom', () =>
		{
			gantt.ext.zoom.detachEvent(zoom_wait);

			gantt.config.start_date = value.start_date || null;
			gantt.config.end_date = value.end_date || null;
			// Ensure proper format, no extras
			gantt.parse({
				data: value.data || [],
				links: value.links || []
			});

			this._apply_sort();

			// Once we force the start / end date (below), gantt won't recalculate
			// them if the user clears the date, so we store them and use them
			// if the user clears the date.
			this._storedState = {...gantt.getState()};

			// Zooming again once rendered trims the chart to the tasks' range, instead of drawing all the dates
			// out to the start date
			const range = this._attachGanttEvent('onGanttRender', () =>
			{
				gantt.detachEvent(range);

				// Auto-zoom
				this.set_zoom();
				gantt.hideCover();
			});
		});

		// Set zoom to max, in case data spans a large time
		this.set_zoom(value.zoom || 5);

		gantt.addMarker({
			start_date: new Date(),
			css: "today",
			text: this.egw().lang("Today")
		});

		// This render re-sizes gantt to work at highest zoom
		gantt.render();
	}

	/**
	 * The value submitted: the action the user chose with the selected tasks, the zoom level and the duration unit
	 */
	getValue() : any
	{
		return {
			...(this._actionValue || {}),
			zoom: this.zoom,
			duration_unit: this._gantt?.config.duration_unit ?? this._durationUnit
		};
	}

	/**
	 * Dirty once the user chose an action
	 */
	isDirty() : boolean
	{
		return this._actionValue != null;
	}

	resetDirty()
	{
		this._actionValue = null;
	}

	isValid(messages) : boolean
	{
		return true;
	}

	/**
	 * Only our own change events go to the onchange handler, a filter's change is not a change of the chart
	 */
	_oldChange(_ev : Event) : boolean
	{
		if(_ev.target !== this)
		{
			return true;
		}
		return super._oldChange(_ev);
	}

	/**
	 * Refresh given tasks for specified change
	 *
	 * - update, edit: fetch the tasks' projects again from `autoload`
	 * - delete: delete the tasks client-side, no server interaction
	 * - add, or a task that is not in the chart: reload the whole chart
	 *
	 * Ids are task ids, or `app::id` of a project element.
	 *
	 * @param {string[]|string} _task_ids tasks to refresh, default the top-level tasks
	 * @param {string} _type "update", "edit", "delete" or "add", default "edit"
	 * @return Promise resolved once the fetched data is in the chart
	 * @fires refresh
	 */
	refresh(_task_ids? : string | number | (string | number)[], _type? : string) : Promise<void>
	{
		// Framework trying to refresh, but gantt not fully initialized
		if(!this._gantt || !this.autoload)
		{
			return Promise.resolve();
		}
		const gantt = this._gantt;

		// Sanitize arguments
		if(typeof _type == 'undefined')
		{
			_type = 'edit';
		}
		if(typeof _task_ids == 'string' || typeof _task_ids == 'number')
		{
			_task_ids = [_task_ids];
		}
		if(typeof _task_ids == "undefined" || _task_ids === null)
		{
			// Use the root
			_task_ids = (<any>gantt).$data.tasksStore._branches[0];
		}
		const task_ids = <(string | number)[]>_task_ids || [];
		const promises = [];

		for(let update_id of task_ids)
		{
			let type = _type;
			let task = gantt.isTaskExists(update_id) ? gantt.getTask(update_id) : null;
			if(!task && update_id)
			{
				const app_id = String(update_id).split('::');
				const found = gantt.getTaskBy((task) => task.pe_app === app_id[0] && task.pe_app_id === app_id[1], undefined);
				if(found.length)
				{
					// Get the parent project, not the actual element since we can
					// only update projects with autoload
					task = found[0];
					update_id = task.parent;
				}
			}
			if(!task)
			{
				type = null;
			}

			if(type == "edit" || type == "update")
			{
				const value = this.getInstanceManager().getValues(this.getInstanceManager().widgetContainer);
				gantt.showCover();
				promises.push(this.egw().request(this.autoload, [update_id, value, task.parent || false])
					.then((data) =>
					{
						if(this._gantt)
						{
							this._parseKeepingOpen(data);
						}
					}));
			}
			else if(type == "delete")
			{
				gantt.deleteTask(update_id);
			}
			else if(type == "add" && this.egw().dataGetUIDdata(String(update_id))?.data?.data)
			{
				this._parseKeepingOpen(this.egw().dataGetUIDdata(String(update_id)).data);
			}
			else
			{
				// Refresh the whole thing
				promises.push(this.refresh());
				break;
			}
		}

		// Let app code act on it
		this.dispatchEvent(new CustomEvent("refresh", {detail: {ids: task_ids, type: _type}}));

		return Promise.all(promises).then(() =>
		{
			setTimeout(() => {this._gantt?.hideCover()}, 500);
		});
	}

	/**
	 * Add or update tasks fetched from the server, then sort
	 *
	 * The server only marks the levels it opens itself as open, so a task the user opened keeps its open state
	 * instead of taking the server's.
	 */
	private _parseKeepingOpen(data : any)
	{
		const gantt = this._gantt;
		if(!gantt || !data)
		{
			return;
		}
		for(const task of data.data || [])
		{
			if(gantt.isTaskExists(task.id))
			{
				task.open = !!gantt.getTask(task.id).$open;
			}
		}
		gantt.parse(data);
		this._apply_sort();
	}

	/**
	 * Sets the level of detail for the chart, which adjusts the scale(s) across the
	 * top and the granularity of the drag grid.
	 *
	 * @param {number} level Higher levels show more time, at larger granularity.  Without one, the level is chosen
	 *	to fit the tasks' time span.
	 * @return {number} Level set
	 */
	set_zoom(level? : number) : number
	{
		const gantt = this._gantt;
		if(!gantt)
		{
			return level;
		}

		// No level?  Auto calculate.
		if(!level || level < 1)
		{
			// Make sure we have the most up to date info for the calculations
			try
			{
				gantt.refreshData();
			}
			catch(e)
			{
			}

			let max_date : any = 0;
			let min_date : any = Infinity;
			for(const task of gantt.getTaskByTime())
			{
				if(task.start_date && task.start_date > max_date) max_date = task.start_date;
				if(task.start_date && task.start_date < min_date) min_date = task.start_date;
				if(task.end_date && task.end_date > max_date) max_date = task.end_date;
				if(task.end_date && task.end_date < min_date) min_date = task.end_date;
			}
			const difference = (max_date - min_date) / 1000; // seconds
			// Spans more than 2 years
			if(difference > 63113904)
			{
				level = 5;
			}
			// Spans more than 3 months
			else if(difference > 7776000)
			{
				level = 4;
			}
			// More than 3 days
			else if(difference > 86400 * 3)
			{
				level = 3;
			}
			// More than 1 day
			else
			{
				level = 2;
			}
		}

		// Adjust Gantt settings for specified level
		gantt.ext.zoom.setLevel(level);

		gantt.refreshData();
		return level;
	}

	/**
	 * Apply user's sort preference
	 */
	private _apply_sort()
	{
		switch(this.egw().preference('gantt_pm_elementbars_order', 'projectmanager'))
		{
			case "pe_start":
			case "pe_start,pe_end":
				this._gantt.sort('start_date', false);
				break;
			case "pe_end":
				this._gantt.sort('end_date', false);
				break;
			case 'pe_title':
				this._gantt.sort('pe_title', false);
				break;
		}
	}

	/**
	 * Click on the time scale zooms: the top row zooms out, any other zooms in, keeping the clicked date in view
	 */
	private _handleScaleClick(e : MouseEvent)
	{
		const target = <HTMLElement>e.target;
		const line = target?.closest?.('.gantt_scale_line');
		if(!this._gantt || !line || !this._chartNode.contains(line))
		{
			return;
		}
		const gantt = this._gantt;
		const state = gantt.getState();
		const current_position = target.offsetLeft / (target.parentElement?.clientWidth || 1);
		const date = new Date(state.min_date.getTime() + (state.max_date.getTime() - state.min_date.getTime()) * current_position);

		// Make it more consistently go to where you click, instead of the middle of the range
		const id = gantt.ext.zoom.attachEvent("onAfterZoom", () =>
		{
			gantt.ext.zoom.detachEvent(id);
			if(this._gantt)
			{
				this._gantt.showDate(date);
			}
		});

		if(line.parentNode && line.parentNode.firstChild === line && (<Element>line.parentNode).childElementCount > 1)
		{
			gantt.ext.zoom.zoomOut();
		}
		else
		{
			gantt.ext.zoom.zoomIn();
		}
	}

	/**
	 * Attach a handler to the chart, to be detached when this element releases the chart
	 *
	 * The chart's extensions (such as the "Today" marker) attach their own handlers to the same global chart, so
	 * only this element's handlers are detached, never all of them.
	 */
	private _attachGanttEvent(name : string, handler : (...args : any[]) => any) : string
	{
		const id = this._gantt.attachEvent(<any>name, handler);
		this._ganttEventIds.push(id);
		return id;
	}

	/**
	 * Bind the chart's events
	 */
	private _bindGanttEvents()
	{
		const gantt = this._gantt;

		this._attachGanttEvent("onGridHeaderClick", (column_name, e) =>
		{
			if(column_name === "add")
			{
				this._column_selection();
				// Stop the chart from also creating a new task
				return false;
			}
			return true;
		});

		this._attachGanttEvent("onContextMenu", (taskId, linkId, e) =>
		{
			if(this.readonly)
			{
				return false;
			}
			if(taskId)
			{
				this._link_task(taskId);
			}
			else if(linkId)
			{
				this.delete_link_handler(linkId);
				e.stopPropagation();
			}
			return false;
		});

		// Double click
		this._attachGanttEvent("onBeforeLightbox", (id) =>
		{
			this._link_task(id);
			// Don't do gantt default actions, actions handle it
			return false;
		});

		// Update server after dragging a task
		this._attachGanttEvent("onAfterTaskDrag", (id, mode, e) =>
		{
			if(this.readonly)
			{
				return false;
			}

			// Round to nearest 10%
			if(mode === "progress")
			{
				const dragged = gantt.getTask(id);
				dragged.progress = Math.round(dragged.progress * 10) / 10;
				gantt.updateTask(dragged.id);
			}

			const task = {...gantt.getTask(id)};

			// Gantt chart deals with dates as Date objects, format as server likes
			const date_parser = gantt.date.date_to_str((<any>gantt.config).api_date);
			if(task.start_date) task.start_date = date_parser(task.start_date);
			if(task.end_date) task.end_date = date_parser(task.end_date);

			const value = this.getInstanceManager().getValues(this.getInstanceManager().widgetContainer);

			let set = true;
			if(typeof this.onchange == "function")
			{
				if(e)
				{
					e.data = {task: task, mode: mode, value: value};
				}
				set = this.onchange(e, this);
			}
			if(this.ajaxUpdate && set)
			{
				this.egw().request(this.ajaxUpdate, [task, mode, value]);
			}
			return true;
		});

		// Update server for links
		const link_update = (id, link) =>
		{
			if(this.readonly || !this.ajaxUpdate)
			{
				return;
			}
			const send_values = {...link};
			const source = gantt.getTask(link.source);
			const target = gantt.getTask(link.target);
			send_values.parent = source.parent;

			// Make sure we send the element ID, sub-projects don't have that in their ID
			if(source.pe_app === "projectmanager")
			{
				send_values.source = source.pe_app + ":" + source.pe_app_id + ':' + source.pe_id;
			}
			if(target.pe_app === "projectmanager")
			{
				send_values.target = target.pe_app + ":" + target.pe_app_id + ':' + target.pe_id;
			}

			const value = this.getInstanceManager().getValues(this.getInstanceManager().widgetContainer);

			this.egw().request(this.ajaxUpdate, [send_values, 'link', value]).then((new_id) =>
			{
				if(new_id && this._gantt)
				{
					this._gantt.changeLinkId(link.id, new_id);
				}
			});
		};
		this._attachGanttEvent("onAfterLinkAdd", link_update);
		this._attachGanttEvent("onAfterLinkDelete", link_update);

		// Fetch the elements of a project when it is opened
		this._attachGanttEvent("onTaskOpened", (id) =>
		{
			const button = (<any>gantt).$grid_data?.querySelector("[task_id='" + id + "']")?.querySelector(".gantt_close,.gantt_open");
			if(button)
			{
				const width = getComputedStyle(button).width;
				button.classList.add("loading");
				button.classList.remove("gantt_open", "gantt_close");
				button.style.width = width;
			}
			this.refresh(id).then(() =>
			{
				button?.classList.remove("loading");
			});
			return true;
		});
		// Wait a bit to slow down users, otherwise they might try to close it before refresh is done
		this._attachGanttEvent("onTaskClosed", () =>
		{
			gantt.showCover();
			setTimeout(() => {this._gantt?.hideCover()}, 500);
			return true;
		});

		// Filters
		this._attachGanttEvent("onBeforeTaskDisplay", (id, task) => taskMatchesFilters(task, this._currentFilters()));
	}

	/**
	 * Id and value of every child input, read once per round of task display
	 */
	private _currentFilters() : GanttFilter[]
	{
		if(!this._filterCache)
		{
			const filters = [];
			this.iterateOver((widget) =>
			{
				if(widget !== this && widget.id)
				{
					filters.push({id: widget.id, value: widget.getValue()});
				}
			}, this, et2_IInput);
			this._filterCache = filters;
			queueMicrotask(() => {this._filterCache = null;});
		}
		return this._filterCache;
	}

	/**
	 * A filter changed: show the matching tasks, and for the date filters the chosen date range
	 */
	private _handleFilterChange(ev : Event)
	{
		const widget = <any>ev.composedPath().find((node : any) => node === this ||
			node && typeof node.getValue === "function" && node.id);
		if(!widget || widget === this || !this._gantt)
		{
			return;
		}
		const gantt = this._gantt;

		// A filter is not a change to submit
		widget.resetDirty?.();

		this._filterCache = null;
		gantt.refreshData();

		// Start date & end date change the display
		if(widget.id == 'start_date' || widget.id == 'end_date')
		{
			const start = <any>this.getWidgetById('start_date');
			const end = <any>this.getWidgetById('end_date');
			gantt.config.start_date = start && start.getValue() ? filterDay(start.getValue()) : null;
			// End date is inclusive
			gantt.config.end_date = end && end.getValue() ? filterDayEnd(end.getValue()) : null;
			if(gantt.config.end_date && gantt.config.end_date <= gantt.config.start_date)
			{
				gantt.config.end_date = null;
				end?.set_value(null);
			}
			this.set_zoom();
			gantt.render();
		}
	}

	/**
	 * Confirm & delete link
	 */
	delete_link_handler(link_id : string | number)
	{
		Et2Dialog.show_dialog((button) =>
			{
				if(button == Et2Dialog.YES_BUTTON)
				{
					this._gantt?.deleteLink(link_id);
				}
			},
			'delete link?',
			'delete'
		);
	}

	/**
	 * Let the user choose the columns, and keep the choice as preference
	 */
	private _column_selection()
	{
		const columns = this._columns.map(col => ({value: col.name, label: col.label}));
		const columns_selected = this._columns.filter(col => !col.hide).map(col => col.name);

		if(this._columnDialog)
		{
			(<any>this._columnDialog).show();
			return;
		}
		this._columnDialog = new Et2Dialog(this.egw());
		this._columnDialog.transformAttributes({
			destroyOnClose: false,
			title: this.egw().lang("Select columns"),
			buttons: Et2Dialog.BUTTONS_OK_CANCEL,
			template: this.egw().link(this.egw().webserverUrl + "/projectmanager/templates/default/gantt_column_selection.xet"),
			callback: (button, values) =>
			{
				if(button == Et2Dialog.OK_BUTTON)
				{
					columns.forEach((column, i) =>
					{
						this._columns[i].hide = values.columns.indexOf(column.value) < 0;
					});
					this.set_columns(this._columns);

					// Update Implicit preference
					this.egw().set_preference(this.getInstanceManager().app, 'gantt_columns_' + this.id, values.columns);
				}
			},
			value: {
				content: {columns: columns_selected},
				sel_options: {columns: columns}
			}
		});
		document.body.appendChild(this._columnDialog);
	}

	/**
	 * Make the chart a container in the action system: it can not be selected itself, its tasks are added as they
	 * are used (see _link_task()).  Actions without their own handler submit the chosen action.
	 *
	 * @param {object} actions {ID: {attributes..}+} map of egw action information
	 */
	protected _link_actions(actions)
	{
		const objectManager = egw_getAppObjectManager(true, this.getInstanceManager()?.app);
		let widget_object = objectManager.getObjectById(this.id);
		if(widget_object == null || widget_object.manager !== this._actionManager)
		{
			// A reloaded template leaves the previous chart's object behind with the same id.  Tasks are looked up by
			// that id, so it has to go, or they end up in the old object and the context menu stays empty.
			widget_object?.remove();
			widget_object = objectManager.insertObject(false, new EgwActionObject(
				this.id, objectManager, <any>new EgwEt2WidgetObject(this),
				this._actionManager || objectManager.manager.getActionById(this.id) || objectManager.manager,
				EGW_AO_FLAG_IS_CONTAINER
			));
		}
		else
		{
			widget_object.setAOI(<any>new EgwEt2WidgetObject(this));
			widget_object.flags = EGW_AO_FLAG_IS_CONTAINER;
		}

		// Delete all old objects
		widget_object.clear();
		widget_object.unregisterActions();
		widget_object.updateActionLinks(this._get_action_links(actions));

		// Submit with most actions
		this._actionManager?.setDefaultExecute((action, selected) =>
		{
			this._actionValue = {
				action: action.id,
				selected: selected.map(object => object.id)
			};

			// downloads need a regular submit via POST (no Ajax)
			if(action.data?.postSubmit)
			{
				this.getInstanceManager().postSubmit();
			}
			else
			{
				this.getInstanceManager().submit();
			}
		});
	}

	/**
	 * Add a single task to the action system as it is used, instead of all tasks at the start, and select it
	 *
	 * @param {string} taskId
	 */
	private _link_task(taskId : string | number)
	{
		if(!taskId || !this._gantt)
		{
			return;
		}
		const objectManager = egw_getAppObjectManager(true, this.getInstanceManager()?.app);
		const widget_object = objectManager.getObjectById(this.id);
		if(!widget_object)
		{
			return;
		}
		let obj = widget_object.getObjectById(taskId);
		if(!obj)
		{
			obj = widget_object.addObject(taskId, createGanttTaskAOI(this._gantt, taskId));
			obj.data = this._gantt.getTask(taskId);
			obj.updateActionLinks((<any>widget_object).actionLinks);
		}
		widget_object.setAllSelected(false);
		obj.setSelected(true);
		widget_object.updateSelectedChildren(obj, true);
	}

	/**
	 * Fit the grid (left) part to its columns, within the width we have
	 *
	 * @param {number} width wanted width, default the sum of the columns' widths
	 */
	private _set_grid_width(width? : number)
	{
		if(typeof width === "undefined")
		{
			width = 0;
			for(const column of this.ganttConfig.columns)
			{
				width += parseInt(column._width) || 300;
			}
		}

		if(width != this.ganttConfig.grid_width || typeof this.ganttConfig.grid_width == 'undefined')
		{
			this.ganttConfig.grid_width = Math.min(Math.max(200, width), Math.max(300, this.clientWidth));
		}

		if(this._gantt)
		{
			this._gantt.config.grid_width = this.ganttConfig.grid_width;
		}
	}

	/**
	 * Prepare for printing
	 *
	 * Asks which columns to print and whether to print horizontally (all tasks) or rotated (all dates), as browsers
	 * cannot print pages wider than the paper.  The chart is sized to show everything.
	 *
	 * @return Promise resolved once ready to print, rejected if the user cancelled
	 */
	beforePrint() : Promise<void>
	{
		const gantt = this._gantt;
		if(!gantt)
		{
			return Promise.resolve();
		}
		this.classList.add('print');

		const grid = <HTMLElement>(<any>gantt).$grid;
		const scale = <HTMLElement>(<any>gantt).$task_scale;
		const container = <HTMLElement>(<any>gantt).$container;
		const max_width = Math.max(
			(grid?.offsetWidth || 0) + (scale?.scrollWidth || scale?.offsetWidth || 0),
			container?.offsetWidth || 0
		);
		const max_height = Math.max(
			grid?.offsetHeight || 0,
			container?.offsetHeight || 0
		);

		const pref = 'gantt_columns_print';
		const app = this.getInstanceManager().app;

		// Column preference exists?  Set it now
		// Preferences come back as an object with numeric keys, the select wants a list
		const stored = this.egw().preference(pref, app);
		const print_columns = stored ? <string[]>Object.values(stored) : null;
		if(print_columns)
		{
			this._columns.forEach(col => col.hide = print_columns.indexOf(col.name) < 0);
			this.set_columns(this._columns);
		}

		// Make gantt chart "full size"
		this._chartNode.style.width = max_width + 'px';
		this._chartNode.style.height = max_height + 'px';
		gantt.render();

		const size = Math.max(max_width, max_height) + 'px';
		this._chartNode.style.setProperty("width", size, "important");
		this._chartNode.style.setProperty("height", size, "important");
		// Force layout
		void this._chartNode.offsetHeight;

		const columns = this._columns.map(col => ({value: col.name, label: col.label}));
		const columns_selected = this._columns.filter(col => !col.hide).map(col => col.name);

		let base_url = this.getInstanceManager().template_base_url;
		if(base_url.substr(base_url.length - 1) === '/')
		{
			base_url = base_url.slice(0, -1);	// otherwise we generate a url //api/templates, which is wrong
		}

		return new Promise<void>((resolve, reject) =>
		{
			const dialog = new Et2Dialog(this.egw());
			dialog.transformAttributes({
				callback: (button, value) =>
				{
					if(button !== Et2Dialog.OK_BUTTON)
					{
						// Give dialog a chance to close, or it will be in the print
						window.setTimeout(() => reject(), 0);
						return;
					}
					// Columns
					columns.forEach((column, i) =>
					{
						this._columns[i].hide = value.columns.indexOf(column.value) < 0;
					});
					this.set_columns(this._columns);
					this.egw().set_preference(app, pref, value.columns);

					if(value.orientation === 'vertical' && this._gantt)
					{
						this._chartNode.style.setProperty("height", max_width + 'px', "important");
						container.style.transform = 'rotate(-90deg) translateX(-' + max_width + 'px)';
						container.style.transformOrigin = 'top left';
					}
					// Give dialog a chance to close, or it will be in the print
					window.setTimeout(() => resolve(), 0);
				},
				buttons: Et2Dialog.BUTTONS_OK_CANCEL,
				title: this.egw().lang('Print'),
				template: this.egw().link(base_url + '/projectmanager/templates/default/gantt_print_dialog.xet'),
				value: {
					content: {columns: print_columns || columns_selected},
					sel_options: {columns: columns}
				}
			});
			document.body.appendChild(dialog);
		});
	}

	/**
	 * Undo what beforePrint() did
	 */
	afterPrint()
	{
		this.classList.remove('print');
		const container = <HTMLElement>(<any>this._gantt)?.$container;
		if(container)
		{
			container.style.transform = '';
			container.style.transformOrigin = '';
			container.style.marginLeft = '';
		}
		this._chartNode.style.width = "100%";
		this._chartNode.style.height = "100%";

		// Back to the user's column choice
		const value = this.egw().preference('gantt_columns_gantt', this.getInstanceManager().app);
		if(value)
		{
			const columns = <string[]>Object.values(value);
			this._columns.forEach(col => col.hide = columns.indexOf(col.name) < 0);
			this.set_columns(this._columns);
		}
		this._handleResize();
	}

	updated(changedProperties : PropertyValues)
	{
		super.updated(changedProperties);
		if(changedProperties.has("readonly") && this._gantt && this._gantt.config.readonly !== !!this.readonly)
		{
			this._gantt.config.readonly = !!this.readonly;
			this._gantt.render();
		}
	}

	render()
	{
		return html`
			<div class="gantt__header" part="header">
				<slot name="header"></slot>
			</div>
			<div class="gantt__chart" part="chart">
				<slot></slot>
			</div>
		`;
	}
}
