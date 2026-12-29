import {assert} from "@open-wc/testing";
import * as sinon from "sinon";
import {Et2Gantt} from "../Et2Gantt";
import {egw_getActionManager, egw_getAppObjectManager} from "../../../../api/js/egw_action/egw_action";
import type {Et2Textbox} from "../../../../api/js/etemplate/Et2Textbox/Et2Textbox";
// Registers et2-textbox and et2-textbox_ro, used as filters and as a column widget
import "../../../../api/js/etemplate/Et2Textbox/Et2Textbox";
import "../../../../api/js/etemplate/Et2Textbox/Et2TextboxReadonly";

/**
 * Contract under test: projectmanager-gantt shows the tasks it is given in the (global, single) dhtmlx chart,
 * filters them by its header inputs, refreshes them from the server and submits only what the user chose.
 *
 * Setup strategy: a real element with the real chart in a sized box.  The server is a stubbed egw().request, the
 * etemplate a stub instance manager: loading a template needs a server.
 *
 * Environment: real timers and layout, a 1000x600 px box.
 */

const egwStub = {
	lang: (label : string) => label,
	tooltipBind: () => {},
	tooltipUnbind: () => {},
	image: () => "",
	preference: () => null,
	set_preference: () => {},
	app_name: () => "projectmanager",
	link: (url : string) => url,
	debug: sinon.stub(),
	debug_level: () => 0,
	request: sinon.stub().resolves({data: [], links: []}),
	dataGetUIDdata: () => null,
	webserverUrl: "",
	lang_notranslate: (s : string) => s
};
window.egw = function() { return egwStub; } as any;
Object.assign(window.egw, egwStub);

const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => resolve()));

async function until(condition : () => boolean, frames = 120)
{
	for(let i = 0; i < frames && !condition(); i++)
	{
		await frame();
	}
}

const instanceManager = {
	app: "projectmanager",
	template_base_url: "",
	widgetContainer: null,
	getValues: () => ({gantt: {}})
};

/** Two tasks in a project, local times */
function sampleValue()
{
	return {
		data: [
			{id: "projectmanager::1", text: "Project", start_date: new Date(2026, 0, 5, 8), end_date: new Date(2026, 0, 20, 17),
				pe_app: "projectmanager", pe_app_id: "1", open: true, cat_id: "30", pe_resources: ["5"]},
			{id: "infolog:10:100", text: "Task A", start_date: new Date(2026, 0, 5, 8), end_date: new Date(2026, 0, 8, 17),
				parent: "projectmanager::1", pe_app: "infolog", pe_app_id: "10", cat_id: "31", pe_resources: ["5", "9"]},
			{id: "infolog:11:101", text: "Task B", start_date: new Date(2026, 0, 12, 8), end_date: new Date(2026, 0, 20, 17),
				parent: "projectmanager::1", pe_app: "infolog", pe_app_id: "11", cat_id: "30", pe_resources: ["7"]}
		],
		links: []
	};
}

/** A header filter, made from markup: Et2 widgets set attributes in their constructor, which createElement() refuses */
function textbox(id : string) : Et2Textbox
{
	const holder = document.createElement("div");
	holder.innerHTML = `<et2-textbox id="${id}" slot="header"></et2-textbox>`;
	return <Et2Textbox>holder.firstElementChild;
}

let box : HTMLElement;

async function mount(id = "gantt") : Promise<Et2Gantt>
{
	const el = <Et2Gantt>document.createElement("projectmanager-gantt");
	el.id = id;
	el.autoload = "projectmanager_gantt::ajax_gantt_project";
	el.ajaxUpdate = "projectmanager_gantt::ajax_update";
	(<any>el).getInstanceManager = () => instanceManager;
	box.append(el);
	await el.updateComplete;
	await until(() => !!el.gantt);
	return el;
}

/** Load a value and wait until the chart has drawn it */
async function load(el : Et2Gantt, value : {data : any[], links : any[]} = sampleValue())
{
	el.set_value(value);
	await until(() => el.gantt.getTaskByTime().length === value.data.length);
	await frame();
}

/** Text of the tasks the chart shows */
function shown(el : Et2Gantt) : string[]
{
	const visible = [];
	el.gantt.eachTask(task => { if(el.gantt.isTaskVisible(task.id)) visible.push(task.text); });
	return visible;
}

describe("projectmanager-gantt", () =>
{
	beforeEach(() =>
	{
		box = document.createElement("div");
		box.style.cssText = "width: 1000px; height: 600px; display: flex; flex-direction: column;";
		document.body.append(box);
		egwStub.request.resetHistory();
		egwStub.debug.resetHistory();
	});

	afterEach(() =>
	{
		box.remove();
		sinon.restore();
	});

	it("is registered and puts the chart in itself", async() =>
	{
		const el = await mount();
		assert.instanceOf(el, Et2Gantt);
		assert.isNotNull(el.gantt, "chart initialised");
		assert.isNotNull(el.querySelector(".et2-gantt__chart .gantt_layout_root, .et2-gantt__chart .gantt_container"),
			"chart drawn in its node");
	});

	it("shows the tasks of the value it is given", async() =>
	{
		const el = await mount();
		await load(el);
		assert.sameMembers(shown(el), ["Project", "Task A", "Task B"]);
	});

	it("escapes a task's title before the chart renders it as HTML", async() =>
	{
		const el = await mount();
		const malicious = '<img src=x onerror=alert(1)>';
		await load(el, {
			data: [{
				id: "projectmanager::1", text: malicious,
				start_date: new Date(2026, 0, 5, 8), end_date: new Date(2026, 0, 20, 17),
				pe_app: "projectmanager", pe_app_id: "1", open: true
			}],
			links: []
		});
		const task = el.gantt.getTask("projectmanager::1");

		const barLabel = el.gantt.templates.task_text(task.start_date, task.end_date, task);
		assert.notInclude(barLabel, "<img", "task bar label must not carry a live tag");
		assert.include(barLabel, "&lt;img", "escaped instead");

		const gridCell = el.columns[0].template(task);
		assert.notInclude(gridCell, "<img", "grid cell must not carry a live tag");
		assert.include(gridCell, "&lt;img", "escaped instead");
	});

	it("submits zoom and duration unit, but no action until the user chose one", async() =>
	{
		const el = await mount();
		await load(el);
		const value = el.getValue();
		assert.notProperty(value, "action");
		assert.property(value, "zoom");
		assert.equal(value.duration_unit, "minute");
		assert.isFalse(el.isDirty());
	});

	it("shows only one chart per window, a second element stays empty", async() =>
	{
		const first = await mount("gantt");
		const second = await mount("other");
		await frame();
		assert.isNotNull(first.gantt);
		assert.isNull(second.gantt, "second element has no chart");
		assert.isTrue(egwStub.debug.calledWith("error"), "and says why");
	});

	it("passes the chart on once the element showing it is gone", async() =>
	{
		const first = await mount("gantt");
		first.remove();
		const second = await mount("other");
		assert.isNotNull(second.gantt);
	});

	it("a reloaded chart's tasks get the actions, not the previous chart's", async() =>
	{
		const objectManager = egw_getAppObjectManager(true, "projectmanager");
		const actions = {edit: {caption: "Edit"}};
		// Each loaded template has its own instance manager, which registers its own action manager
		const ownTemplate = (el : Et2Gantt, uniqueId : string) =>
		{
			const template = {...instanceManager, uniqueId};
			(<any>el).getInstanceManager = () => template;
			egw_getActionManager((<any>window.egw()).appName, true, 1).addAction("actionManager", uniqueId);
		};
		const first = await mount("gantt");
		ownTemplate(first, "first-load");
		first.actions = <any>actions;
		await load(first);
		// Reloading a template destroys its widgets first, so the element no longer knows its template when it is
		// removed, and leaves its action object behind
		(<any>first).getInstanceManager = () => null;
		first.remove();

		// A reloaded template is a new element with the same id
		const second = await mount("gantt");
		ownTemplate(second, "second-load");
		second.actions = <any>actions;
		await load(second);
		(<any>second)._link_task("infolog:10:100");

		const containers = objectManager.children.filter(o => o.id === "gantt");
		assert.lengthOf(containers, 1, "only the new chart's object is left");
		assert.isNotNull(containers[0].getObjectById("infolog:10:100"), "and the task is in it");
		containers[0].remove();
	});

	it("a read-only chart does not let tasks be dragged, an editable one does", async() =>
	{
		const el = await mount();
		await load(el);
		assert.isFalse(!!el.gantt.config.readonly, "editable by default");

		el.readonly = true;
		await el.updateComplete;
		assert.isTrue(el.gantt.config.readonly, "read-only chart");

		el.readonly = false;
		await el.updateComplete;
		assert.isFalse(el.gantt.config.readonly, "editable again");
	});

	it("draws the Today marker again once the chart was passed on", async() =>
	{
		// The marker is only drawn when today is within the chart's dates
		const day = 24 * 60 * 60 * 1000;
		const aroundToday = () => ({
			data: [{id: "infolog:12:102", text: "Now", start_date: new Date(Date.now() - 2 * day),
				end_date: new Date(Date.now() + 2 * day), pe_app: "infolog", pe_app_id: "12"}],
			links: []
		});
		const first = await mount("gantt");
		await load(first, aroundToday());
		assert.lengthOf(first.querySelectorAll(".gantt_marker.today"), 1, "first element draws it");
		first.remove();

		// A reloaded template is a new element taking over the chart
		const second = await mount("other");
		await load(second, aroundToday());
		assert.lengthOf(second.querySelectorAll(".gantt_marker.today"), 1, "the next element draws it too");
	});

	it("filters tasks by its header inputs: every set filter has to match, lists on any common entry", async() =>
	{
		const el = await mount();
		const cat = textbox("cat_id");
		const resources = textbox("pe_resources");
		el.append(cat, resources);
		el.addChild(cat);
		el.addChild(resources);
		await cat.updateComplete;
		await load(el);

		const set = async(input : Et2Textbox, value : string) =>
		{
			input.value = value;
			input.dispatchEvent(new Event("change", {bubbles: true}));
			await frame();
		};

		await set(cat, "30");
		assert.sameMembers(shown(el), ["Project", "Task B"]);

		await set(resources, "5");
		assert.sameMembers(shown(el), ["Project"], "category 30 AND resource 5");

		await set(cat, "");
		assert.sameMembers(shown(el), ["Project", "Task A"], "resource 5 is one of Task A's");

		await set(resources, "");
		assert.sameMembers(shown(el), ["Project", "Task A", "Task B"]);
	});

	it("a filter change does not make the chart a change to submit", async() =>
	{
		const el = await mount();
		const onchange = sinon.spy();
		el.onchange = onchange;
		const cat = textbox("cat_id");
		el.append(cat);
		el.addChild(cat);
		await cat.updateComplete;
		await load(el);

		cat.value = "30";
		cat.dispatchEvent(new Event("change", {bubbles: true}));
		await frame();
		assert.isFalse(onchange.called, "chart's onchange not called for a filter");
		assert.isFalse(el.isDirty());
	});

	it("refresh() of a deleted task removes it without asking the server", async() =>
	{
		const el = await mount();
		await load(el);
		await el.refresh("infolog:10:100", "delete");
		assert.isFalse(el.gantt.isTaskExists("infolog:10:100"));
		assert.isFalse(egwStub.request.called);
	});

	it("refresh() of an edited element fetches its project again", async() =>
	{
		const el = await mount();
		await load(el);
		const refreshed = sampleValue();
		refreshed.data[1].text = "Task A edited";
		egwStub.request.resolves({data: refreshed.data, links: []});
		const event = sinon.spy();
		el.addEventListener("refresh", event);

		// An app::id is matched to the task of that element
		await el.refresh("infolog::10", "edit");

		assert.isTrue(egwStub.request.calledOnce);
		const [method, params] = egwStub.request.firstCall.args;
		assert.equal(method, "projectmanager_gantt::ajax_gantt_project");
		assert.equal(params[0], "projectmanager::1", "the element's project is fetched");
		assert.equal(el.gantt.getTask("infolog:10:100").text, "Task A edited");
		assert.isTrue(event.calledOnce, "refresh event for app code");
	});

	it("refresh() keeps a sub-project open that the user opened, though the server sends it closed", async() =>
	{
		const el = await mount();
		const withSub = () =>
		{
			const value = sampleValue();
			value.data.push(
				<any>{id: "projectmanager::2", text: "Sub-project", start_date: new Date(2026, 0, 6, 8),
					end_date: new Date(2026, 0, 9, 17), parent: "projectmanager::1", pe_app: "projectmanager", pe_app_id: "2",
					open: false},
				<any>{id: "infolog:12:102", text: "Sub task", start_date: new Date(2026, 0, 6, 8),
					end_date: new Date(2026, 0, 7, 17), parent: "projectmanager::2", pe_app: "infolog", pe_app_id: "12"}
			);
			return value;
		};
		await load(el, withSub());
		el.gantt.open("projectmanager::2");
		egwStub.request.resetHistory();

		// What "No" in the update confirmation does: refresh everything, the server sends the sub-project closed
		egwStub.request.resolves(withSub());
		await el.refresh();

		assert.isTrue(egwStub.request.called);
		assert.isTrue(el.gantt.getTask("projectmanager::2").$open, "still open");
		assert.include(shown(el), "Sub task");
	});

	it("refresh() of an added task without its data reloads the whole chart", async() =>
	{
		const el = await mount();
		await load(el);
		egwStub.request.resolves(sampleValue());
		await el.refresh("infolog::99", "add");
		assert.isTrue(egwStub.request.calledOnce);
		assert.equal(egwStub.request.firstCall.args[1][0], "projectmanager::1", "top-level project fetched");
	});

	it("clicking the add column's header opens the column selection, it does not add a task", async() =>
	{
		const el = await mount();
		await load(el);
		const selection = sinon.stub(<any>el, "_column_selection");
		const result = el.gantt.callEvent("onGridHeaderClick", ["add", new MouseEvent("click")]);
		assert.isTrue(selection.calledOnce);
		assert.isFalse(result, "default (create a task) cancelled");
	});

	it("columns with a widget render that widget's read-only element", async() =>
	{
		const el = await mount();
		el.columns = [
			{name: "text", label: "Title", tree: true, width: "*"},
			{name: "pe_resources", label: "Resources", widget: "textbox", width: 100}
		];
		await load(el);
		const cell = el.querySelector(".gantt_column_pe_resources");
		assert.isNotNull(cell);
		assert.equal(cell.firstElementChild?.localName, Et2Gantt.widgetTag("textbox"));
		assert.equal(Et2Gantt.widgetTag("textbox"), "et2-textbox_ro");
		assert.equal(Et2Gantt.widgetTag("no-such-widget"), "no-such-widget");
	});
});
