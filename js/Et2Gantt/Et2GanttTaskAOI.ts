/**
 * EGroupware - ProjectManager - action object interface for one gantt task
 *
 * @license https://opensource.org/licenses/gpl-license.php GPL - GNU General Public License
 * @package projectmanager
 * @link https://www.egroupware.org
 */

import {egwActionObjectInterface} from "../../../api/js/egw_action/egw_action";
import {
	EGW_AI_DRAG_OUT,
	EGW_AI_DRAG_OVER,
	EGW_AO_STATE_SELECTED
} from "../../../api/js/egw_action/egw_action_constants";
import {egwBitIsSet} from "../../../api/js/egw_action/egw_action_common";

/**
 * Connects one task bar of the gantt chart to the action system.
 *
 * The task's DOM node is what the context menu binds to.  Selecting the action object selects
 * the task in the chart, and dragging something over the task marks its node with the
 * `draggedOver` class.
 *
 * @param {GanttStatic} gantt the chart the task lives in
 * @param {string|number} taskId id of the task in the chart
 */
export function createGanttTaskAOI(gantt : GanttStatic, taskId : string | number) : egwActionObjectInterface
{
	const aoi : any = new egwActionObjectInterface();

	aoi.node = gantt.getTaskNode(taskId);
	aoi.id = taskId;
	aoi.doGetDOMNode = () => aoi.node;

	aoi.doTriggerEvent = (_event : number) =>
	{
		if(_event == EGW_AI_DRAG_OVER)
		{
			aoi.node?.classList.add("draggedOver");
		}
		if(_event == EGW_AI_DRAG_OUT)
		{
			aoi.node?.classList.remove("draggedOver");
		}
	};

	aoi.doSetState = (_state : number) =>
	{
		if(!gantt || !gantt.isTaskExists(taskId))
		{
			return;
		}
		if(egwBitIsSet(_state, EGW_AO_STATE_SELECTED))
		{
			gantt.selectTask(taskId);
		}
		else
		{
			gantt.unselectTask(taskId);
		}
	};

	return aoi;
}
