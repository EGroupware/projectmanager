import {assert} from "@open-wc/testing";
import {filterDay, filterDayEnd, taskMatchesFilter, taskMatchesFilters} from "../Et2GanttFilter";

/**
 * Contract under test: which tasks the gantt chart's header filters let through.
 *
 * A task shows only if every set filter matches.  Dates are compared as whole calendar days: a date filter's value
 * is the chosen day written as UTC midnight, while task dates are in the browser's time.
 */

/** A date filter's value for a calendar day, the way et2-date gives it */
const day = (y : number, m : number, d : number) => new Date(Date.UTC(y, m - 1, d)).toISOString();

/** A task from local times */
const task = (start : Date, end : Date | null, extra : Record<string, any> = {}) =>
	({start_date: start, end_date: end, ...extra});

describe("Et2Gantt filters", () =>
{
	it("filterDay() gives local midnight of the chosen day, whatever the UTC offset", () =>
	{
		const d = filterDay(day(2026, 8, 28));
		assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()], [2026, 7, 28, 0]);
	});

	it("filterDayEnd() gives the midnight after the chosen day", () =>
	{
		const d = filterDayEnd(day(2026, 12, 31));
		assert.deepEqual([d.getFullYear(), d.getMonth(), d.getDate(), d.getHours()], [2027, 0, 1, 0]);
	});

	it("an unset filter, or an empty list, lets every task through", () =>
	{
		const t = task(new Date(2026, 0, 1), new Date(2026, 0, 2), {cat_id: "5"});
		assert.isTrue(taskMatchesFilter(t, {id: "cat_id", value: ""}));
		assert.isTrue(taskMatchesFilter(t, {id: "cat_id", value: null}));
		assert.isTrue(taskMatchesFilter(t, {id: "cat_id", value: []}));
	});

	it("the end date filter includes the whole chosen day", () =>
	{
		const lateOnTheDay = task(new Date(2026, 7, 28, 22, 13), new Date(2026, 7, 29, 8));
		const nextDay = task(new Date(2026, 7, 29, 0, 0), new Date(2026, 7, 29, 8));
		assert.isTrue(taskMatchesFilter(lateOnTheDay, {id: "end_date", value: day(2026, 8, 28)}));
		assert.isFalse(taskMatchesFilter(nextDay, {id: "end_date", value: day(2026, 8, 28)}));
	});

	it("the start date filter keeps tasks that end on or after the chosen day, and tasks without an end", () =>
	{
		const value = day(2026, 8, 28);
		assert.isTrue(taskMatchesFilter(task(new Date(2026, 7, 1), new Date(2026, 7, 28, 0, 30)), {id: "start_date", value}));
		assert.isFalse(taskMatchesFilter(task(new Date(2026, 7, 1), new Date(2026, 7, 27, 23, 59)), {id: "start_date", value}));
		assert.isTrue(taskMatchesFilter(task(new Date(2026, 7, 1), null), {id: "start_date", value}));
	});

	it("a filter that is not a task field does not restrict", () =>
	{
		assert.isTrue(taskMatchesFilter(task(new Date(), new Date()), {id: "no_such_field", value: "x"}));
	});

	it("a scalar field matches loosely, ids arrive as strings and numbers", () =>
	{
		const t = task(new Date(), new Date(), {cat_id: 30, filter: "ongoing"});
		assert.isTrue(taskMatchesFilter(t, {id: "cat_id", value: "30"}));
		assert.isFalse(taskMatchesFilter(t, {id: "cat_id", value: "31"}));
		assert.isTrue(taskMatchesFilter(t, {id: "filter", value: "ongoing"}));
		assert.isFalse(taskMatchesFilter(t, {id: "filter", value: "done"}));
	});

	it("a list on either side matches on any common entry", () =>
	{
		const t = task(new Date(), new Date(), {pe_resources: ["5", "9"]});
		assert.isTrue(taskMatchesFilter(t, {id: "pe_resources", value: "9"}));
		assert.isTrue(taskMatchesFilter(t, {id: "pe_resources", value: [7, 9]}));
		assert.isFalse(taskMatchesFilter(t, {id: "pe_resources", value: ["7"]}));
		// a list-like object, as PHP sends a list with gaps in its keys
		assert.isTrue(taskMatchesFilter(task(new Date(), new Date(), {pe_resources: {1: "5", 3: "9"}}),
			{id: "pe_resources", value: "5"}));
		// list filter against a scalar field
		assert.isTrue(taskMatchesFilter(task(new Date(), new Date(), {cat_id: "30"}), {id: "cat_id", value: ["30", "31"]}));
	});

	it("a task shows only if every set filter matches", () =>
	{
		const t = task(new Date(2026, 0, 5), new Date(2026, 0, 6), {cat_id: "30", pe_resources: ["5"]});
		assert.isTrue(taskMatchesFilters(t, [{id: "cat_id", value: "30"}, {id: "pe_resources", value: "5"}]));
		assert.isFalse(taskMatchesFilters(t, [{id: "cat_id", value: "30"}, {id: "pe_resources", value: "9"}]));
		assert.isFalse(taskMatchesFilters(t, [{id: "cat_id", value: "31"}, {id: "pe_resources", value: "5"}]));
		assert.isTrue(taskMatchesFilters(t, []));
	});
});
