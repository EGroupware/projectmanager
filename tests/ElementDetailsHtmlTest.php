<?php

namespace EGroupware\Projectmanager;

require_once realpath(__DIR__.'/../../api/tests/AppTest.php');	// Application test base

use EGroupware\Api;
use EGroupware\Api\Link;

/**
 * projectmanager_elements_ui::get_rrows() shows pe_details (a linked entry's own description,
 * eg. the project's own pm_description for its "self" row) through an et2-html widget, which
 * only trusts the server to have already purified the value - get_rrows() must do that itself,
 * the same way the edit dialog's own 'ds[pe_details]' value is purified.
 */
class ElementDetailsHtmlTest extends Api\AppTest
{
	protected $pm_id;

	const UNSAFE_DESCRIPTION = '<script>alert(1)</script><p onclick="alert(2)">text</p>';

	protected function setUp() : void
	{
		Link::run_notifies();

		$bo = new \projectmanager_bo();
		$this->mockTracking($bo, 'projectmanager_tracking');

		$so = new \projectmanager_so();
		$stale = $so->read(array('pm_number' => 'ELEMENT-DETAILS-HTML-TEST'));
		if ($stale && $stale['pm_id'])
		{
			$bo->history = '';
			$bo->delete($stale['pm_id'], true);
		}

		$bo->save(array(
			'pm_number'      => 'ELEMENT-DETAILS-HTML-TEST',
			'pm_title'       => 'Auto-test for '.$this->name(),
			'pm_status'      => 'active',
			'pm_description' => self::UNSAFE_DESCRIPTION,
		), true, false);
		$this->pm_id = (int)$bo->data['pm_id'];
		$this->assertGreaterThan(0, $this->pm_id, 'Could not make test project');

		$GLOBALS['egw_info']['user']['preferences']['projectmanager']['current_project'] = $this->pm_id;
		Api\Cache::unsetSession('projectmanager', 'projectelements_list');
	}

	protected function tearDown() : void
	{
		Api\Cache::unsetSession('projectmanager', 'projectelements_list');
		try
		{
			if ($this->pm_id)
			{
				$bo = new \projectmanager_bo();
				$this->mockTracking($bo, 'projectmanager_tracking');
				$bo->history = '';
				$bo->delete($this->pm_id, true);

				$so = new \projectmanager_so();
				if ($so->read($this->pm_id)) $so->delete($this->pm_id);
			}
		}
		finally
		{
			Link::run_notifies();
			unset($GLOBALS['projectmanager_bo']);
			unset($GLOBALS['projectmanager_elements_bo']);
		}
	}

	/**
	 * Fetch the element list's own "self" row (the project itself), details shown (filter2 bit 1)
	 *
	 * @return array
	 */
	protected function selfRow() : array
	{
		$ui = new \projectmanager_elements_ui();
		$query = array(
			'start'      => 0,
			'num_rows'   => 10,
			'filter'     => 'all',
			'filter2'    => 1,	// show details
			'col_filter' => array('pm_id' => $this->pm_id),
			'order'      => 'pe_modified',
			'sort'       => 'DESC',
		);
		$rows = $readonlys = array();
		$ui->get_rrows($query, $rows, $readonlys);

		$this->assertNotEmpty($rows, 'get_rrows() returned no rows at all');
		$this->assertSame('projectmanager', $rows[0]['pe_app'] ?? null, 'first row is not the project itself');

		return $rows[0];
	}

	public function testDetailsAreNotRawHtml()
	{
		$row = $this->selfRow();

		$this->assertArrayHasKey('pe_details', $row);
		$this->assertStringNotContainsString('<script', $row['pe_details'], 'a <script> tag must not survive into the row');
		$this->assertStringNotContainsString('onclick=', $row['pe_details'], 'an inline event handler must not survive into the row');
		$this->assertNotSame(self::UNSAFE_DESCRIPTION, $row['pe_details'], 'the value must actually be transformed, not passed through');
	}

	public function testDetailsAreOmittedWhenNotRequested()
	{
		$ui = new \projectmanager_elements_ui();
		$query = array(
			'start'      => 0,
			'num_rows'   => 10,
			'filter'     => 'all',
			'filter2'    => 0,	// details not shown
			'col_filter' => array('pm_id' => $this->pm_id),
			'order'      => 'pe_modified',
			'sort'       => 'DESC',
		);
		$rows = $readonlys = array();
		$ui->get_rrows($query, $rows, $readonlys);

		$this->assertNotEmpty($rows);
		$this->assertArrayNotHasKey('pe_details', $rows[0]);
	}
}
