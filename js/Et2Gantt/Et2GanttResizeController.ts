/**
 * EGroupware - ProjectManager - follow the size of a gantt chart
 *
 * @license https://opensource.org/licenses/gpl-license.php GPL - GNU General Public License
 * @package projectmanager
 * @link https://www.egroupware.org
 */

import type {ReactiveController, ReactiveControllerHost} from "lit";

/**
 * Calls back whenever the host changes size, while it is connected.
 *
 * A host that is not displayed has no size; the callback runs again once it is shown, so a chart initialised while
 * hidden is laid out as soon as it becomes visible.
 */
export class Et2GanttResizeController implements ReactiveController
{
	private host : ReactiveControllerHost & HTMLElement;
	private callback : () => void;
	private observer : ResizeObserver | null = null;

	constructor(host : ReactiveControllerHost & HTMLElement, callback : () => void)
	{
		this.host = host;
		this.callback = callback;
		host.addController(this);
	}

	hostConnected()
	{
		this.observer = new ResizeObserver(() => this.callback());
		this.observer.observe(this.host);
	}

	hostDisconnected()
	{
		this.observer?.disconnect();
		this.observer = null;
	}
}
