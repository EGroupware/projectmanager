/**
 * EGroupware - ProjectManager - client-side filtering of gantt tasks
 *
 * @license https://opensource.org/licenses/gpl-license.php GPL - GNU General Public License
 * @package projectmanager
 * @link https://www.egroupware.org
 */

/**
 * One filter: the id of the filter input, which names the task field it compares against, and its current value
 */
export interface GanttFilter
{
	id : string;
	value : any;
}

/**
 * Midnight, in the browser's time, of the day a date filter holds
 *
 * A date widget's value is the user's calendar day written as UTC midnight (eg. "2026-08-28T00:00:00Z"), while the
 * chart's task dates are in the browser's time.  Comparing them directly would shift the day by the UTC offset.
 */
export function filterDay(value : any) : Date
{
	const date = new Date(value);
	return new Date(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate());
}

/**
 * Midnight after the day a date filter holds, see filterDay()
 */
export function filterDayEnd(value : any) : Date
{
	const day = filterDay(value);
	return new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1);
}

/**
 * A filter is set when it has a value; an empty list counts as unset
 */
function isSet(value : any) : boolean
{
	if(Array.isArray(value))
	{
		return value.length > 0;
	}
	return !!value;
}

/**
 * Turn a scalar into a one-element list, and any list-like object into a list
 */
function toList(value : any) : any[]
{
	if(Array.isArray(value))
	{
		return value;
	}
	if(value && typeof value === "object")
	{
		return Object.values(value);
	}
	return [value];
}

/**
 * Check one task against one filter
 *
 * - `start_date` and `end_date` are an inclusive date range: a task shows if it overlaps it.  A task without an end
 *   date passes the start date filter.
 * - A filter whose id is not a field of the task does not restrict it.
 * - When the task field or the filter value is a list (or both are), any common entry is a match.
 * - Otherwise the field has to equal the value, loosely, as ids arrive as both strings and numbers.
 */
export function taskMatchesFilter(task : any, filter : GanttFilter) : boolean
{
	const {id, value} = filter;
	if(!isSet(value))
	{
		return true;
	}
	switch(id)
	{
		case "start_date":
			return !task.end_date || task.end_date.valueOf() >= filterDay(value).valueOf();
		case "end_date":
			// End date is inclusive: the whole day counts
			return task.start_date.valueOf() < filterDayEnd(value).valueOf();
	}
	if(typeof task[id] === "undefined")
	{
		return true;
	}
	const field = task[id];
	if((field && typeof field === "object") || typeof value === "object")
	{
		const wanted = toList(value).map(String);
		return toList(field).some(entry => wanted.includes(String(entry)));
	}
	return field == value;
}

/**
 * A task shows only if every set filter matches
 */
export function taskMatchesFilters(task : any, filters : GanttFilter[]) : boolean
{
	return filters.every(filter => taskMatchesFilter(task, filter));
}
