/**
 * ProjectManager: scenarios of its own for the browser leak and error scan
 *
 * One per view other than its project list: the elements and the prices of the first project seed.php
 * beside this file creates (its lists: shown, refreshed, left for the project list again) and its
 * Gantt chart (shown until its tasks are drawn, left again). Without that project or its rows they
 * fail.
 *
 * Loaded by api/tests/scan/scenarios.mts, which describes what such a file exports and how its
 * scenarios are run.
 *
 * @link https://www.egroupware.org
 * @package projectmanager
 * @subpackage tests
 * @license http://opensource.org/licenses/gpl-license.php GPL - GNU General Public License
 */
import type {Driver} from '../../../api/tests/scan/driver.mts';
import {inPage} from '../../../api/tests/scan/egw.mts';
import type {AppScenarios} from '../../../api/tests/scan/scenarios.mts';

/** title the first project of seed.php starts with */
const PROJECT = 'Scan seed 001';

/** show a view of ProjectManager for the seeded project and wait until it is loaded; a list is refreshed once more */
const show = (d : Driver, view : string, refresh = false) => d.evaluate(inPage(async({view, refresh, search} : {view : string, refresh : boolean, search : string}, h) =>
{
	const w = window as any;
	const pm = w.app.projectmanager;
	// the project the seed gave elements and prices: the first seeded one
	if (!w.scanProject)
	{
		const found = await w.egw.request('EGroupware\\Api\\Etemplate\\Widget\\Link::ajax_link_search',
			['projectmanager', '', search, {num_rows: 1}]);
		// the result lists {value: id, label: title} under their index, next to "total", the number of matches
		const first : any = Object.entries(found ?? {}).find(([key]) => key !== 'total')?.[1];
		w.scanProject = parseInt(first?.value ?? first?.id);
		if (!w.scanProject) throw new Error(`projectmanager: no project "${search}", is the instance seeded?`);
	}
	const template = pm.views[view]?.etemplate;
	if (!template) throw new Error(`projectmanager: its ${view} view is not loaded`);
	const loaded = async() =>
	{
		const end = Date.now() + 60_000;
		await h.delay(100);
		for (let stable = 0; stable < 3; await h.delay(100))
		{
			const nm = template.widgetContainer.getWidgetById('nm');
			const gantt = view === 'gantt' ? template.widgetContainer.getWidgetById('gantt')?.gantt : null;
			const busy = view === 'gantt' ? !gantt?.getTaskCount?.() :
				nm && view !== 'list' && (nm.isLoading || (nm.totalCount > 0 && !nm.getLoadedRowIds().some((id : any) => id)));
			stable = busy ? 0 : stable + 1;
			if (Date.now() > end) throw new Error(`projectmanager: its ${view} view still loading after 60000 ms`);
		}
		await h.idle('projectmanager');
	};
	pm.show(view, view === 'list' ? undefined : w.scanProject);
	await loaded();
	if (pm.view !== view) throw new Error(`projectmanager did not show its ${view} view, but ${pm.view}`);
	if (refresh)
	{
		const nm = template.widgetContainer.getWidgetById('nm');
		if (!nm.totalCount) throw new Error(`projectmanager: its ${view} view has no rows, is the instance seeded?`);
		nm.refresh();
		await loaded();
	}
}), {view, refresh, search: PROJECT});

export const scenarios : AppScenarios = Object.fromEntries(Object.entries({
	'elements list': 'elements',
	'price list': 'prices',
	'gantt chart': 'gantt',
}).map(([kind, view]) => [kind, {
	iterate: async(d : Driver) =>
	{
		await show(d, view, view !== 'gantt');
		await show(d, 'list');
	},
	// also when an iteration failed: the other scenarios start from the project list
	teardown: (d : Driver) => show(d, 'list'),
}]));
