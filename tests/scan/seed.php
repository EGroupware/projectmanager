<?php
/**
 * ProjectManager: seed data for the browser leak and error scan
 *
 * Gives each of ProjectManager's lists enough rows that it scrolls, all owned by the scan's test user:
 *
 *  - projects: active projects
 *  - elements: the first seeded project gets the seeded InfoLog entries as its elements (none if the
 *    user has no InfoLog)
 *  - prices:   pricelist items with a price of the first seeded project (general prices need a
 *    ProjectManager administrator)
 *
 * Run by api/tests/scan/seed.php in a session of the test user, which provides $scan (the user, the
 * number of rows wanted, titles, and the loop creating the missing rows). Idempotent: only what is
 * missing from the wanted number is created, nothing is changed or deleted.
 *
 * @link https://www.egroupware.org
 * @package projectmanager
 * @subpackage tests
 * @license http://opensource.org/licenses/gpl-license.php GPL - GNU General Public License
 */

use EGroupware\Api;
use EGroupware\Api\Link;

/** @var object $scan */
(static function(object $scan) : void
{
	$db = $GLOBALS['egw']->db;
	$like = static fn(string $column) => Api\Db\SqlFragment::raw($column.' LIKE '.$db->quote('Scan seed %'));

	// projects
	$bo = new projectmanager_bo();
	$scan->seed('projectmanager projects', $scan->seeded('egw_pm_projects', 'pm_title', 'pm_creator'), $scan->rows,
		static function(int $n) use ($bo, $scan)
		{
			$bo->init();
			// save and set the modifier, no notifications
			$error = $bo->save([
				'pm_number'      => sprintf('SCAN-%03d', $n),
				'pm_title'       => $scan->title($n, $scan->words[$n % 10]),
				'pm_status'      => 'active',
				// the title is the project's own, as when typed into its dialog: without that mark a project takes
				// it from its elements, which have none to give
				'pm_overwrite'   => 1024,	// PM_TITLE
				// prices need a project accounted by budget or pricelist: the others take everyone's budget rights
				'pm_accounting_type' => 'pricelist',
				'pm_description' => "Seeded for the browser leak scan, project $n",
			], true, false);
			if ($error || empty($bo->data['pm_id']))
			{
				throw new Exception("projectmanager: can not save project $n: $error");
			}
		});
	$pm_id = (int)$db->select('egw_pm_projects', 'pm_id', [$like('pm_title'), 'pm_creator' => $scan->account_id],
		__LINE__, __FILE__, 0, 'ORDER BY pm_id', 'projectmanager', 1)->fetchColumn();
	if (!$pm_id) throw new Exception('projectmanager: no seeded project to give elements and prices');

	// elements of the first project: the seeded InfoLog entries, each becomes an element by being linked to it
	if (isset($GLOBALS['egw_info']['user']['apps']['infolog']))
	{
		$have = (int)$db->select('egw_pm_elements', 'COUNT(*)', ['pm_id' => $pm_id],
			__LINE__, __FILE__, false, '', 'projectmanager')->fetchColumn();
		$entries = [];
		foreach($db->select('egw_infolog', 'info_id', [$like('info_subject'), 'info_owner' => $scan->account_id],
			__LINE__, __FILE__, 0, 'ORDER BY info_id', 'infolog', $scan->rows) as $row)
		{
			$entries[] = (int)$row['info_id'];
		}
		$scan->seed('projectmanager elements', $have, count($entries), static function(int $n) use ($entries, $pm_id)
		{
			if (!Link::link('projectmanager', $pm_id, 'infolog', $entries[$n - 1]))
			{
				throw new Exception("projectmanager: can not link InfoLog entry {$entries[$n - 1]} to project $pm_id");
			}
		});
		// elements are created when the links are notified, usually only once the request ends
		Link::run_notifies();
		(new projectmanager_elements_bo($pm_id))->sync_all($pm_id);
	}

	// prices of the first project
	$pricelist = new projectmanager_pricelist_bo($pm_id);
	$have = (int)$db->select('egw_pm_pricelist', 'COUNT(*)', [$like('pl_title')],
		__LINE__, __FILE__, false, '', 'projectmanager')->fetchColumn();
	$scan->seed('projectmanager prices', $have, $scan->rows, static function(int $n) use ($pricelist, $pm_id, $scan)
	{
		// set directly, as the price dialog does: save() would not take the project from keys passed to it
		$pricelist->data = [
			'pl_title'       => $scan->title($n, $scan->words[$n % 10]),
			'pl_description' => "Seeded for the browser leak scan, price $n",
			'pl_unit'        => 'h',
			'pm_id'          => $pm_id,
			'prices'         => [],
			'project_prices' => [['pl_price' => 10 + $n, 'pl_validsince' => 0]],
		];
		if (($error = $pricelist->save())) throw new Exception("projectmanager: can not save price $n: $error");
	});
})($scan);
