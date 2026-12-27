"""Scheduled clean-up: expired trash, deleted workspaces and old board views.

Each board, project or workspace is deleted on its own: a savepoint before it, a commit after it.
One that fails is rolled back to its savepoint, logged, and skipped, so the rest still go and the
failure does not undo everything else or block every later run.
"""

import frappe
from frappe.utils import add_days, now_datetime

from oqiva.constants import BOARD_DOCTYPE
from oqiva.services import board_service
from oqiva.utils.settings import get_setting

BATCH = 500
VIEW_RETENTION_DAYS = 90
WORKSPACE_RETENTION_DAYS = 30  # A deleted workspace can still be recovered by a site admin until then
SAVEPOINT = "oqiva_purge_item"


def _delete_each(names: list[str], delete, what: str) -> int:
	"""Run ``delete`` for each name in its own savepoint. Returns how many were deleted."""
	done = 0
	for name in names:
		try:
			frappe.db.savepoint(SAVEPOINT)
			delete(name)
		except Exception:
			frappe.db.rollback(save_point=SAVEPOINT)
			frappe.log_error(title=f"Oqiva: could not delete {what} {name}")
			continue
		frappe.db.commit()  # nosemgrep -- a scheduled job owns its transaction
		done += 1
	return done


def purge_expired_trash() -> None:
	"""Delete boards and projects that have sat in Trash past the retention period."""
	cutoff = add_days(now_datetime(), -int(get_setting("trash_retention_days")))
	boards = frappe.get_all(
		BOARD_DOCTYPE, filters={"is_trashed": 1, "trashed_on": ["<", cutoff]}, pluck="name", limit=BATCH
	)
	_delete_each(boards, board_service.delete_board_records, "board")
	projects = frappe.get_all(
		"Oqiva Project", filters={"is_trashed": 1, "trashed_on": ["<", cutoff]}, pluck="name", limit=BATCH
	)
	_delete_each(projects, delete_project_records, "project")
	frappe.db.commit()  # nosemgrep -- a scheduled job owns its transaction


def delete_project_records(project: str) -> None:
	"""Delete a project. Boards still pointing at it move to the workspace root."""
	frappe.db.set_value(BOARD_DOCTYPE, {"project": project}, "project", None, update_modified=False)
	frappe.db.set_value(
		BOARD_DOCTYPE, {"trashed_with_project": project}, "trashed_with_project", None, update_modified=False
	)
	frappe.delete_doc(
		"Oqiva Project",
		project,
		ignore_permissions=True,
		force=True,
		delete_permanently=True,
		flags={"oqiva_service": True},
	)


def purge_deleted_workspaces() -> None:
	"""Daily: delete for good the workspaces deleted more than ``WORKSPACE_RETENTION_DAYS`` ago.

	Boards go first, each with its versions, pictures, comments, share links and shares; then the
	projects; then the members, pending invites and the workspace itself. At most ``BATCH`` boards
	are deleted per run, so a huge workspace is finished over several days; it is removed only
	once nothing of it is left."""
	cutoff = add_days(now_datetime(), -WORKSPACE_RETENTION_DAYS)
	workspaces = frappe.get_all(
		"Oqiva Workspace",
		filters={"is_deleted": 1, "deleted_on": ["<", cutoff]},
		pluck="name",
		order_by="deleted_on asc",
		limit=BATCH,
	)
	budget = BATCH
	for workspace in workspaces:
		boards = frappe.get_all(BOARD_DOCTYPE, filters={"workspace": workspace}, pluck="name", limit=budget)
		budget -= _delete_each(boards, board_service.delete_board_records, "board")
		if frappe.db.exists(BOARD_DOCTYPE, {"workspace": workspace}):
			if budget <= 0:
				break  # carry on next run
			continue  # a board would not go (logged): it must not hold up the other workspaces
		projects = frappe.get_all("Oqiva Project", filters={"workspace": workspace}, pluck="name")
		_delete_each(projects, delete_project_records, "project")
		_delete_each([workspace], delete_workspace_records, "workspace")
		if budget <= 0:
			break
	frappe.db.commit()  # nosemgrep -- a scheduled job owns its transaction


def delete_workspace_records(workspace: str) -> None:
	"""Delete a workspace that no longer holds boards, with its members and pending invites."""
	if frappe.db.exists(BOARD_DOCTYPE, {"workspace": workspace}) or frappe.db.exists(
		"Oqiva Project", {"workspace": workspace}
	):
		raise frappe.ValidationError("The workspace still holds boards or projects.")
	frappe.db.delete("Oqiva Pending Invite", {"workspace": workspace})
	frappe.db.delete("Oqiva Workspace Member", {"workspace": workspace})
	frappe.delete_doc(
		"Oqiva Workspace",
		workspace,
		ignore_permissions=True,
		force=True,
		delete_permanently=True,
		flags={"oqiva_service": True},
	)


def prune_board_views() -> None:
	"""Forget board views older than the retention period."""
	cutoff = add_days(now_datetime(), -VIEW_RETENTION_DAYS)
	frappe.db.delete("Oqiva Board View", {"last_opened_on": ["<", cutoff]})
	frappe.db.commit()  # nosemgrep -- a scheduled job owns its transaction
