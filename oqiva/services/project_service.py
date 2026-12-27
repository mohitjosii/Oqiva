"""Projects: create, edit, archive, trash, restore."""

import frappe
from frappe import _
from frappe.query_builder.functions import Count
from frappe.utils import now_datetime

from oqiva.access import may, require, resolve
from oqiva.access.guard import service_write
from oqiva.constants import PROJECT_COLORS
from oqiva.exceptions import OqivaError, OqivaForbidden

_FIELDS = [
	"name",
	"workspace",
	"project_name",
	"description",
	"color",
	"icon",
	"archived_on",
	"is_trashed",
	"trashed_on",
	"modified",
]


Board = frappe.qb.DocType("Oqiva Board")


def _check_color(color: str) -> str:
	if color not in PROJECT_COLORS:
		raise OqivaError(_("Choose one of the available colours."))
	return color


def _with_flags(row: dict) -> dict:
	return {**row, "archived": bool(row.get("archived_on")), "trashed": bool(row.get("is_trashed"))}


def list_projects(
	user: str, workspace: str, include_archived: bool = False, trashed: bool = False
) -> list[dict]:
	"""Projects of a workspace the user belongs to, with board counts.

	By default the live ones; ``include_archived`` adds archived ones. ``trashed`` lists only the
	projects in Trash instead (Members and above, as for trashed boards), newest first, with
	``board_count`` the boards that went to Trash with each and ``can_restore``."""
	ctx = resolve.workspace_context(user, workspace)
	require(ctx, "project:view")
	if trashed:
		if ctx.role_rank < 1:
			raise OqivaForbidden()
		rows = frappe.get_all(
			"Oqiva Project",
			filters={"workspace": workspace, "is_trashed": 1},
			fields=_FIELDS,
			order_by="trashed_on desc",
			limit_page_length=0,
		)
		counts = _board_counts(rows, (Board.trashed_with_project, None))
		restore = may(ctx, "project:restore")
		return [
			{**_with_flags(r), "board_count": counts.get(r.name, 0), "can_restore": restore} for r in rows
		]
	filters = {"workspace": workspace, "is_trashed": 0}
	if not include_archived:
		filters["archived_on"] = ["is", "not set"]
	rows = frappe.get_all(
		"Oqiva Project", filters=filters, fields=_FIELDS, order_by="project_name asc", limit_page_length=0
	)
	counts = {}
	if ctx.role_rank >= 1:  # a Guest is not told how many boards they cannot see
		counts = _board_counts(rows, (Board.project, Board.is_trashed == 0))
	return [{**_with_flags(r), "board_count": counts.get(r.name, 0)} for r in rows]


def _board_counts(rows: list, by: tuple) -> dict:
	"""Boards per project. ``by`` is the board field holding the project and an extra condition."""
	if not rows:
		return {}
	field, condition = by
	query = (
		frappe.qb.from_(Board)
		.select(field, Count(Board.name))
		.where(field.isin([r.name for r in rows]))
		.groupby(field)
	)
	if condition is not None:
		query = query.where(condition)
	return dict(query.run())


def get_project(user: str, project: str) -> dict:
	"""One project the user can see."""
	ctx, row = resolve.project_context(user, project)
	require(ctx, "project:view")
	return _with_flags(frappe.db.get_value("Oqiva Project", row.name, _FIELDS, as_dict=True))


def create_project(
	user: str, workspace: str, project_name: str, description: str | None, color: str, icon: str | None
) -> dict:
	"""Create a project. Members and above."""
	ctx = resolve.workspace_context(user, workspace)
	require(ctx, "project:create")
	doc = service_write(frappe.new_doc("Oqiva Project"))
	doc.update(
		{
			"workspace": workspace,
			"project_name": project_name,
			"description": description,
			"color": _check_color(color),
			"icon": icon,
			"created_by_user": user,
		}
	)
	doc.insert(ignore_permissions=True)
	return get_project(user, doc.name)


def update_project(
	user: str,
	project: str,
	project_name: str | None = None,
	description: str | None = None,
	color: str | None = None,
	icon: str | None = None,
) -> dict:
	"""Edit a project. ``None`` leaves a field unchanged; an empty string clears it."""
	ctx, row = resolve.project_context(user, project)
	require(ctx, "project:update")
	doc = service_write(frappe.get_doc("Oqiva Project", row.name))
	if project_name is not None:
		doc.project_name = project_name
	if description is not None:
		doc.description = description
	if color is not None:
		doc.color = _check_color(color)
	if icon is not None:
		doc.icon = icon
	doc.save(ignore_permissions=True)
	return get_project(user, doc.name)


def set_archived(user: str, project: str, archived: bool) -> dict:
	"""Archive or unarchive a project."""
	ctx, row = resolve.project_context(user, project)
	require(ctx, "project:archive")
	frappe.db.set_value("Oqiva Project", row.name, "archived_on", now_datetime() if archived else None)
	return get_project(user, row.name)


def trash_project(user: str, project: str) -> dict:
	"""Move a project to Trash together with its live boards.

	Each board is marked with the project so a restore brings back exactly those.
	"""
	ctx, row = resolve.project_context(user, project)
	require(ctx, "project:trash")
	now = now_datetime()
	frappe.db.set_value("Oqiva Project", row.name, {"is_trashed": 1, "trashed_on": now})
	frappe.db.set_value(
		"Oqiva Board",
		{"project": row.name, "is_trashed": 0},
		{"is_trashed": 1, "trashed_on": now, "trashed_with_project": row.name},
	)
	return {"name": row.name}


def restore_project(user: str, project: str) -> dict:
	"""Restore a trashed project and the boards that were trashed with it."""
	ctx, row = resolve.project_context(user, project, include_trashed=True)
	require(ctx, "project:restore")
	frappe.db.set_value("Oqiva Project", row.name, {"is_trashed": 0, "trashed_on": None})
	frappe.db.set_value(
		"Oqiva Board",
		{"trashed_with_project": row.name},
		{"is_trashed": 0, "trashed_on": None, "trashed_with_project": None},
	)
	return get_project(user, row.name)
