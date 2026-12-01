<?php
/**
 * The project list's status and undelete actions enforce their rules on the server.
 *
 * @package projectmanager
 * @subpackage tests
 */

namespace EGroupware\Projectmanager;

use EGroupware\Api;

require_once realpath(__DIR__ . '/../../api/tests/AppTest.php');

/**
 * projectmanager_bo::save() checks no ACL, as it also writes the totals of projects the user may
 * not edit, so projectmanager_ui::action() has to enforce what the context menu only offers:
 * - "Modify status" never sets the deleted status (deleting needs the DELETE right) nor a
 *   status that does not exist
 * - "Recover" needs the EDIT right and only applies to a deleted project
 */
class ProjectStatusActionAclTest extends \EGroupware\Api\AppTest
{
	/**
	 * @var \projectmanager_bo
	 */
	protected $bo;

	protected $pm_id;

	protected function setUp() : void
	{
		Api\Link::run_notifies();

		$this->bo = new \projectmanager_bo();
		$this->assertFalse((bool)$this->bo->save(array(
			'pm_number'      => 'TEST-STATUSACL',
			'pm_title'       => 'Auto-test for ' . $this->name(),
			'pm_status'      => 'active',
			'pm_description' => 'Project status action ACL test',
		), true, false), 'Error making test project');
		$this->pm_id = $this->bo->data['pm_id'];
	}

	protected function tearDown() : void
	{
		if ($this->pm_id)
		{
			try
			{
				$this->bo->delete(array('pm_id' => $this->pm_id), true);
			}
			catch (\Exception $e)
			{
				unset($e);
			}
		}
		unset($GLOBALS['projectmanager_elements_bo']);
		$this->pm_id = null;
	}

	protected function projectStatus() : ?string
	{
		return $GLOBALS['egw']->db->select('egw_pm_projects', 'pm_status',
			array('pm_id' => $this->pm_id), __LINE__, __FILE__, false, '', 'projectmanager')
			->fetchColumn() ?: null;
	}

	protected function setStatus(string $status) : void
	{
		$GLOBALS['egw']->db->update('egw_pm_projects', array('pm_status' => $status),
			array('pm_id' => $this->pm_id), __LINE__, __FILE__, 'projectmanager');
	}

	protected function runAction(string $action, &$success, &$failed) : void
	{
		$ui = new \projectmanager_ui();
		$action_msg = $msg = null;
		$ui->action($action, array($this->pm_id), false, $success, $failed, $action_msg, 'project_list', $msg);
	}

	public function testStatusActionDoesNotDelete()
	{
		$this->runAction('status_deleted', $success, $failed);

		$this->assertSame('active', $this->projectStatus(), 'the status action must not delete a project');
		$this->assertSame(0, $success);
		$this->assertSame(1, $failed);
	}

	public function testStatusActionRejectsUnknownStatus()
	{
		$this->runAction('status_madeup', $success, $failed);

		$this->assertSame('active', $this->projectStatus(), 'an unknown status must not be stored');
		$this->assertSame(1, $failed);
	}

	public function testStatusActionStillSetsAKnownStatus()
	{
		$this->runAction('status_archive', $success, $failed);

		$this->assertSame('archive', $this->projectStatus());
		$this->assertSame(1, $success);
	}

	public function testUndeleteLeavesAProjectThatIsNotDeleted()
	{
		$this->setStatus('archive');
		$this->runAction('undelete', $success, $failed);

		$this->assertSame('archive', $this->projectStatus(), 'recover must only apply to a deleted project');
		$this->assertSame(1, $failed);
	}

	public function testUndeleteRecoversADeletedProject()
	{
		$this->setStatus('deleted');
		$this->runAction('undelete', $success, $failed);

		$this->assertSame('active', $this->projectStatus());
		$this->assertSame(1, $success);
	}
}
