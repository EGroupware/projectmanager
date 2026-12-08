<?php
/**
 * EGroupware ProjectManager: a READ grant does not open private projects
 *
 * @link https://www.egroupware.org
 * @package projectmanager
 * @license http://opensource.org/licenses/gpl-license.php GPL - GNU General Public License
 */

namespace EGroupware\Projectmanager\Access;

require_once __DIR__.'/../../../api/tests/LoggedInTest.php';
require_once __DIR__.'/../../../api/tests/AclFixtureTrait.php';

use EGroupware\Api;
use EGroupware\Api\Acl;
use EGroupware\Api\AclFixtureTrait;
use EGroupware\Api\LoggedInTest;

/**
 * The owner has a public and a private project; the actor holds READ (without PRIVAT) or no grant from the owner.
 *
 * projectmanager_bo::check_acl() caches the rights per user and project for the request. A private project needs
 * the PRIVAT grant or a role, so it has to stay refused on every access in the same request, not only on the
 * first one, and its link title stays empty. The public project is readable with READ, and not without a grant.
 *
 * Owner and actor are fresh accounts in test groups only (not in Default), with the projectmanager run right.
 * The projects are made by the owner, without notifications, and purged in tearDown().
 */
class PrivateProjectReadTest extends LoggedInTest
{
	use AclFixtureTrait;

	const APP = 'projectmanager';

	/** @var int[] projects to purge */
	protected $ids = [];

	/** @var int */
	protected $owner;

	/** @var int */
	protected $actor;

	/** @var int public project of the owner */
	protected $public;

	/** @var int private project of the owner */
	protected $private;

	/** @var string unique tag of this test's fixtures */
	protected $tag;

	protected function setUp() : void
	{
		parent::setUp();
		$this->tag = 'acltest_'.bin2hex(random_bytes(3));
		$this->owner = $this->createTestAccount();
		$this->actor = $this->createTestAccount();
		$this->isolateTestAccount($this->owner, [$this->createTestGroup([$this->owner])], [self::APP]);
		$this->isolateTestAccount($this->actor, [$this->createTestGroup([$this->actor])], [self::APP]);

		[$this->public, $this->private] = $this->asTestAccount($this->owner, fn() => [
			$this->make("{$this->tag} public", 'public'),
			$this->make("{$this->tag} private", 'private'),
		]);
		$this->assertSame('private', $GLOBALS['egw']->db->select('egw_pm_projects', 'pm_access', ['pm_id' => $this->private],
			__LINE__, __FILE__, false, '', self::APP)->fetchColumn(), 'the private fixture must be stored private');
	}

	protected function tearDown() : void
	{
		$ids = array_unique($this->ids);
		$this->ids = [];
		try
		{
			$db = $GLOBALS['egw']->db;
			foreach($ids as $id)
			{
				Api\Link::unlink(0, self::APP, $id, '', '', '', false);
				foreach(['egw_pm_members', 'egw_pm_extra', 'egw_pm_elements', 'egw_pm_milestones', 'egw_pm_projects'] as $table)
				{
					$db->delete($table, ['pm_id' => $id], __LINE__, __FILE__, self::APP);
				}
				(new Api\Storage\History(self::APP))->delete($id);
			}
		}
		finally
		{
			$this->restoreAclFixtures();
			parent::tearDown();
		}
	}

	/**
	 * Create a project of the current user, without notifications
	 */
	protected function make(string $title, string $access) : int
	{
		$bo = new \projectmanager_bo();
		$bo->init();
		$err = $bo->save(['pm_title' => $title, 'pm_number' => $title, 'pm_access' => $access,
			'pm_creator' => $GLOBALS['egw_info']['user']['account_id'], 'pm_status' => 'active'], true, false, true);
		$this->assertEmpty($err, "could not create $title");
		return $this->ids[] = (int)$bo->data['pm_id'];
	}

	public function testReadGrantDoesNotOpenPrivateProject()
	{
		$this->setAcl(self::APP, $this->actor, $this->owner, Acl::READ);

		$actual = $this->asTestAccount($this->actor, function()
		{
			$bo = new \projectmanager_bo();
			$read = new \projectmanager_bo();
			return [
				// the second call finds the rights of the first one in the cache
				'check_acl 1' => (bool)$bo->check_acl(Acl::READ, $this->private),
				'check_acl 2' => (bool)$bo->check_acl(Acl::READ, $this->private),
				'read 1' => is_array($read->read($this->private)),
				'read 2' => is_array($read->read($this->private)),
				'read new bo' => is_array((new \projectmanager_bo())->read($this->private)),
			];
		});
		$this->assertSame(['check_acl 1' => false, 'check_acl 2' => false, 'read 1' => false, 'read 2' => false,
			'read new bo' => false], $actual);
	}

	public function testReadGrantOpensPublicProject()
	{
		$this->setAcl(self::APP, $this->actor, $this->owner, Acl::READ);

		$actual = $this->asTestAccount($this->actor, function()
		{
			$bo = new \projectmanager_bo();
			return [
				'read 1' => $bo->read($this->public)['pm_title'] ?? null,
				'read 2' => $bo->read($this->public)['pm_title'] ?? null,
			];
		});
		$this->assertSame(['read 1' => "{$this->tag} public", 'read 2' => "{$this->tag} public"], $actual);
	}

	public function testNoGrantRefusesProjects()
	{
		$actual = $this->asTestAccount($this->actor, function()
		{
			$bo = new \projectmanager_bo();
			return [
				'public' => is_array($bo->read($this->public)),
				'public again' => is_array($bo->read($this->public)),
				'private' => is_array($bo->read($this->private)),
				'private again' => is_array($bo->read($this->private)),
			];
		});
		$this->assertSame(['public' => false, 'public again' => false, 'private' => false, 'private again' => false], $actual);
	}

	public function testReadGrantGivesNoLinkTitleOfPrivateProject()
	{
		$this->setAcl(self::APP, $this->actor, $this->owner, Acl::READ);

		$actual = $this->asTestAccount($this->actor, function()
		{
			Api\Link::init_static(true);
			$titles = [
				'title 1' => Api\Link::title(self::APP, $this->private),
				'title 2' => Api\Link::title(self::APP, $this->private),
			];
			// the link widget asks for the title through ajax_link_title()
			$response = Api\Json\Response::get();
			$response->initResponseArray();
			Api\Etemplate\Widget\Link::ajax_link_title(self::APP, $this->private);
			$titles['ajax'] = json_encode($response->returnResult());
			$titles['public'] = Api\Link::title(self::APP, $this->public);
			return $titles;
		});
		$this->assertEmpty($actual['title 1'], 'no title of the private project');
		$this->assertEmpty($actual['title 2'], 'still no title on the second access');
		$this->assertStringNotContainsString("{$this->tag} private", $actual['ajax'], 'no title through the link widget');
		$this->assertStringContainsString("{$this->tag} public", (string)$actual['public'], 'the public project has a title');
	}
}
