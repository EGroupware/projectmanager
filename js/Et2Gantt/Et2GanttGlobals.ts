/**
 * EGroupware - ProjectManager - look, feel and language of the global gantt chart
 *
 * @license https://opensource.org/licenses/gpl-license.php GPL - GNU General Public License
 * @package projectmanager
 * @link https://www.egroupware.org
 */

let globalsDone = false;

/**
 * Escape a project/element/milestone title (or any other user-supplied text) before a gantt
 * template hands it to dhtmlx-gantt, which inserts a template's return value as HTML
 *
 * @param text
 * @return string
 */
export function escapeHtml(text : string) : string
{
	return (text ?? '').replace(/[&<>"']/g, (c) => ({
		'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
	})[c]);
}

/**
 * Configure the global `gantt` object once per window: the user's language and the templates that make tasks,
 * links and the time scale look the same in every EGroupware gantt chart.
 *
 * Runs on the first connect of an Et2Gantt, not on import, so loading the code costs nothing until a chart is shown.
 */
export function setupGanttGlobals()
{
	if(globalsDone)
	{
		return;
	}
	globalsDone = true;

	loadLocale();

	const config = <any>gantt.config;
	(<any>gantt.templates).api_date = gantt.date.date_to_str(config.api_date || '%Y-%n-%d %H:%i:%s');

	// Set icon to match application
	gantt.templates.grid_file = (item) =>
	{
		if(!item.pe_icon || !egw.image(item.pe_icon))
		{
			return "<div class='gantt_tree_icon gantt_file'></div>";
		}
		return "<div class='gantt_tree_icon' style='background-image: url(\"" + egw.image(item.pe_icon) + "\");'/></div>";
	};

	// CSS for scale row, turns on clickable
	gantt.templates.scale_row_class = (scale) =>
	{
		if(scale.unit != 'minute' && scale.unit != 'month')
		{
			return scale.class || 'et2_clickable';
		}
		return scale.class;
	};

	// Label for task bar
	gantt.templates.task_text = (start, end, task) => task.type == 'milestone' ? '' : escapeHtml(task.text);

	// Include progress text in the bar
	gantt.templates.progress_text = (start, end, task) => "<span>" + Math.round(task.progress * 100) + "% </span>";

	// Highlight weekends
	const weekend = (date : Date) => date.getDay() == 0 || date.getDay() == 6 ? "weekend" : undefined;
	gantt.templates.scale_cell_class = weekend;
	gantt.templates.timeline_cell_class = (item, date) => weekend(date);

	// Planned start and end are shown as a thin bar before / after the task
	gantt.templates.leftside_text = (start, end, task) =>
	{
		if(!task.planned_start)
		{
			return '';
		}
		if(typeof task.planned_start == 'string')
		{
			task.planned_start = (<any>gantt.date).parseDate(task.planned_start, "xml_date");
		}
		const p_start = gantt.posFromDate(task.planned_start) - gantt.posFromDate(start);
		return "<div class='gantt_task_line gantt_task_planned' style='width:" + Math.abs(p_start) + "px; right:" + (p_start > 0 ? -p_start : 0) + "px;'><span>" +
			gantt.date.date_to_str((<any>gantt.config).api_date)(task.planned_start) +
			"</span></div>";
	};
	gantt.templates.rightside_text = (start, end, task) =>
	{
		if(!task.planned_end)
		{
			return '';
		}
		if(typeof task.planned_end == 'string')
		{
			task.planned_end = (<any>gantt.date).parseDate(task.planned_end, "xml_date");
		}
		const p_end = gantt.posFromDate(task.planned_end) - gantt.posFromDate(end);
		return "<div class='gantt_task_line gantt_task_planned' style='left:" + (p_end > 0 ? 0 : p_end) + "px; width:" + Math.abs(p_end) + "px'><span>" +
			gantt.date.date_to_str((<any>gantt.config).api_date)(task.planned_end) +
			"</span></div>";
	};

	// Task styling
	gantt.templates.task_class = (start, end, task) => task.type || "";

	// Links whose constraint the tasks do not meet are marked
	gantt.templates.link_class = (link) =>
	{
		const source = gantt.getTask(link.source);
		const target = gantt.getTask(link.target);
		const types = gantt.config.links;
		let valid = true;
		switch(link.type)
		{
			case types.finish_to_start:
				valid = (source.end_date <= target.start_date);
				break;
			case types.start_to_start:
				valid = (source.start_date <= target.start_date);
				break;
			case types.finish_to_finish:
				valid = (source.end_date >= target.end_date);
				break;
			case types.start_to_finish:
				valid = (source.start_date >= target.end_date);
				break;
		}
		return valid ? '' : 'invalid_constraint';
	};
}

/**
 * Load the chart's texts in the user's language
 *
 * English is the bundle's built-in locale and lives in locale.js, every other language in locale_<lang>.js.  An
 * unknown language is treated as English, rather than asking for a "locale_null.js" that can not exist: the
 * preference is not always loaded yet.  The file is checked before it is imported, because importing a missing
 * file breaks the loading.
 */
function loadLocale()
{
	const lang = egw.preference('lang') || 'en';
	const url = egw.webserverUrl + "/vendor/npm-asset/dhtmlx-gantt/codebase/locale/locale" + (lang != "en" ? "_" + lang : "") + ".js";
	fetch(url, {method: "HEAD"})
		.then((response) =>
		{
			if(!response.ok)
			{
				throw new Error(response.status + " " + response.statusText + " " + url);
			}
			return import(/* @vite-ignore */ url);
		})
		.catch((e) => console.log(e));
}

/**
 * The zoom levels of the chart, from minutes to years, with the headings of their time scales
 *
 * Minute steps and the hour format follow the user's calendar interval and time format preferences.
 */
export function ganttZoomConfig()
{
	const interval = parseInt("" + egw.preference('interval', 'calendar')) || 15;
	const hourFormat = egw.preference('timeformat') == '24' ? "%G:%i" : "%g:%i";
	return {
		levels: [
			{
				name: "minutes",
				min_column_width: 50,
				scales: [
					{unit: "day", step: 1, format: "%F %d"},
					{unit: "minute", step: interval, format: hourFormat}
				]
			},
			{
				name: "day",
				min_column_width: 50,
				scales: [
					{unit: "day", step: 1, format: "%F %d"},
					{unit: "hour", format: hourFormat}
				]
			},
			{
				name: "week",
				min_column_width: 80,
				scales: [
					{unit: "month", format: "%M"},
					{unit: "day", step: 1, format: "%d"}
				]
			},
			{
				name: "month",
				scale_height: 50,
				min_column_width: 120,
				scales: [
					{unit: "month", format: "%F, %Y"},
					{unit: "week", format: "#%W"}
				]
			},
			{
				name: "quarter",
				height: 50,
				min_column_width: 60,
				scales: [
					{unit: "year", step: 1, format: "%Y"},
					{unit: "month", step: 1, format: "%M"},
				]
			},
			{
				name: "year",
				scale_height: 50,
				min_column_width: 30,
				scales: [
					{unit: "year", step: 1, format: "%Y"},
					{
						unit: "quarter", step: 1, format: (date) =>
						{
							const dateToStr = gantt.date.date_to_str("%M");
							const endDate = gantt.date.add(gantt.date.add(date, 3, "month"), -1, "day");
							return dateToStr(date) + " - " + dateToStr(endDate);
						}
					}
				]
			}
		]
	};
}
