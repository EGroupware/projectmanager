<?php
/**
 * The project list's status and undelete actions enforce their rules on the server.
 *
 * @package projectmanager
 * @subpackage tests
 */

namespace EGroupware\Projectmanager;

use EGroupware\Api;
use EGroupware\Api\Acl;
use EGroupware\Api\AclFixtureTrait;

require_once realpath(__DIR__ . '/../../api/tests/AppTest.php');
require_once realpath(__DIR__ . '/../../api/tests/AclFixtureTrait.php');

/**
 * projectmanager_bo::save() checks no ACL, as it also writes the totals of projects the user may
 * not edit, so projectmanager_ui::action() has to enforce what the context menu offers:
 * - "Modify status" only sets one of the statuses; the deleted status deletes the project, so
 *   it needs the DELETE right as well as EDIT
 * - "Recover" needs the EDIT right and only applies to a deleted project
 *
 * The project is created by another user, a test account, who grants the test user EDIT on its
 * projects - with or without DELETE. Projects are kept as deleted ("history"), so there is a
 * deleted status at all.
 */
class ProjectStatusActionAclTest extends \EGroupware\Api\AppTest
{
	use AclFixtureTrait;

	/**
	 * @var \projectmanager_bo
	 */
	protected $bo;

	protected $pm_id;
	protected $creator;

	protected function setUp() : void
	{
		Api\Link::run_notifies();
		$this->setConfig('projectmanager', 'history', 'history');
		$this->creator = $this->otherAccountId();

		$this->bo = new \projectmanager_bo();
		$this->assertFalse((bool)$this->bo->save(array(
			'pm_number'      => 'TEST-STATUSACL',
			'pm_title'       => 'Auto-test for ' . $this->name(),
			'pm_status'      => 'active',
			'pm_description' => 'Project status action ACL test',
		), true, false), 'Error making test project');
		$this->pm_id = $this->bo->data['pm_id'];
		// the other user's project: the test user's rights come only from that user's grant
		$GLOBALS['egw']->db->update('egw_pm_projects', array('pm_creator' => $this->creator),
			array('pm_id' => $this->pm_id), __LINE__, __FILE__, 'projectmanager');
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
			$GLOBALS['egw']->db->delete('egw_pm_projects', array('pm_id' => $this->pm_id), __LINE__, __FILE__, 'projectmanager');
		}
		unset($GLOBALS['projectmanager_elements_bo']);
		$this->pm_id = null;
		$this->restoreAclFixtures();
	}

	protected function grant(int $rights) : void
	{
		$this->grantToCurrentUser('projectmanager', $this->creator, $rights);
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
		$ui = new \projectmanager_ui();	// reads the grants
		$action_msg = $msg = null;
		$ui->action($action, array($this->pm_id), false, $success, $failed, $action_msg, 'project_list', $msg);
	}

	public function testDeletedStatusNeedsDeleteRight()
	{
		$this->grant(Acl::READ|Acl::EDIT);
		$this->runAction('status_deleted', $success, $failed);

		$this->assertSame('active', $this->projectStatus(), 'EDIT alone must not delete a project through its status');
		$this->assertSame(0, $success);
		$this->assertSame(1, $failed);
	}

	public function testDeletedStatusWithDeleteRight()
	{
		$this->grant(Acl::READ|Acl::EDIT|Acl::DELETE);
		$this->runAction('status_deleted', $success, $failed);

		$this->assertSame('deleted', $this->projectStatus());
		$this->assertSame(1, $success);
	}

	public function testStatusActionRejectsUnknownStatus()
	{
		$this->grant(Acl::READ|Acl::EDIT|Acl::DELETE);
		$this->runAction('status_madeup', $success, $failed);

		$this->assertSame('active', $this->projectStatus(), 'an unknown status must not be stored');
		$this->assertSame(1, $failed);
	}

	public function testStatusActionStillSetsAKnownStatus()
	{
		$this->grant(Acl::READ|Acl::EDIT);
		$this->runAction('status_archive', $success, $failed);

		$this->assertSame('archive', $this->projectStatus());
		$this->assertSame(1, $success);
	}

	public function testUndeleteNeedsEditRight()
	{
		$this->grant(Acl::READ);
		$this->setStatus('deleted');
		$this->runAction('undelete', $success, $failed);

		$this->assertSame('deleted', $this->projectStatus(), 'recover needs the EDIT right');
		$this->assertSame(1, $failed);
	}

	public function testUndeleteLeavesAProjectThatIsNotDeleted()
	{
		$this->grant(Acl::READ|Acl::EDIT);
		$this->setStatus('archive');
		$this->runAction('undelete', $success, $failed);

		$this->assertSame('archive', $this->projectStatus(), 'recover must only apply to a deleted project');
		$this->assertSame(1, $failed);
	}

	public function testUndeleteRecoversADeletedProject()
	{
		$this->grant(Acl::READ|Acl::EDIT);
		$this->setStatus('deleted');
		$this->runAction('undelete', $success, $failed);

		$this->assertSame('active', $this->projectStatus());
		$this->assertSame(1, $success);
	}
}
