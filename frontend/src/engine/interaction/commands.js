// What each named command does to the board.

import { copySelection } from "./clipboard"
import { dropEmptyDraft } from "./looseEnds"
import { activeCell } from "./tables"
import { runMindmapCommand } from "../modes/mindmap/commands"
import { runFlowCommand } from "../modes/flowchart/commands"
import { contentBounds, fitView, zoomIn, zoomOut, zoomTo } from "./view"

export function runCommand(store, controller, command, ui = {}) {
	const { state } = store
	switch (command.name) {
		case "undo":
			return store.undo()
		case "redo":
			return store.redo()
		case "selectAll": {
			// Everything on the board: shapes and lines, flowchart steps and arrows, mind map nodes. So
			// Select all then Delete really clears the board.
			const all = [
				...store.objects.value,
				...store.connectors.value,
				...store.flowNodes.value,
				...store.flowEdges.value,
				...store.mapNodes.value,
			].map((item) => item.id)
			return all.length ? store.select(all) : false
		}
		case "copy":
			return copySelection(store)
		case "cut":
			if (state.readonly || !copySelection(store)) return false
			return deleteMixed(store, controller, { label: "Cut", quiet: true })
		case "duplicate":
			return store.duplicate(state.selection)
		case "delete":
			return deleteMixed(store, controller)
		case "editText":
			return editText(store)
		case "nudge":
			return store.moveBy(state.selection, command.dx, command.dy, { coalesce: "nudge" })
		case "escape":
			// One press steps back one level: half-done drag, then tool, then selection.
			if (controller.drag) return controller.cancel()
			if (dropEmptyDraft(store)) return
			if (state.painter) return (state.painter = null)
			if (state.tool !== "select") {
				controller.cancel() // the laser, the eraser's tip and a half-drawn stroke go with the tool
				return (state.tool = "select")
			}
			return store.clearSelection()
		case "tool":
			controller.cancel()
			state.tool = command.tool === "connector" ? state.lastConnectorTool : command.tool
			return
		case "zoomIn":
			return zoomIn(store)
		case "zoomOut":
			return zoomOut(store)
		case "zoomReset":
			return zoomTo(store, 1)
		case "fit":
			return fitView(store)
		case "library":
			state.libraryOpen = !state.libraryOpen
			return
		case "shortcuts":
			return ui.toggleShortcuts?.()
		case "print":
			return ui.print?.()
		default:
			if (["mm.new", "fl.new"].includes(command.name)) {
				controller.cancel()
				state.tool = "select" // a tool picked before it would be in the way of typing
			}
			// The mind map's own commands (mm.child, mm.sibling, ...). They may ask a question first, so
			// they can finish later.
			if (command.name.startsWith("mm.")) return runMindmapCommand(store, command, ui.mindmap)
			if (command.name.startsWith("fl.")) return runFlowCommand(store, command, ui.flowchart)
			return undefined
	}
}

// Types in the one selected thing, if it holds text: a shape, a note, a table, a section's name or a
// line's label. The same as a double-click on it.
function editText(store) {
	const { state } = store
	const [id, ...rest] = state.selection
	if (!id || rest.length || state.tool !== "select") return false
	const object = store.getObject(id)
	if (
		object
			? !["shape", "text", "note", "table", "frame"].includes(object.kind)
			: !store.getConnector(id)
	)
		return false
	state.editingNew = false
	state.editingCell = object?.kind === "table" ? activeCell(store) || { row: 0, col: 0 } : null
	state.editingId = id
	return true
}

export const hasContent = (store) => Boolean(contentBounds(store))

// Delete for a selection that mixes shapes with mind-map nodes or flowchart steps (a drag-select
// over everything): each kind goes through its own delete, so none is silently left behind. The
// diagrams go first because they may ask: a "no" leaves the whole selection as it was.
// Cut is the same without the questions (``quiet``): what goes is on the clipboard.
function deleteMixed(store, controller, { label = "Delete", quiet = false } = {}) {
	const ids = [...store.state.selection]
	const mapIds = store.selectedNodes().map((n) => n.id)
	const flowIds = [...store.selectedFlowNodes(), ...store.selectedFlowEdges()].map((n) => n.id)
	if (!mapIds.length && !flowIds.length) return store.removeItems(ids, { label })
	const diagrams = new Set([...mapIds, ...flowIds])
	const rest = ids.filter((id) => !diagrams.has(id))

	return (async () => {
		const ask = controller.ask
		let refused = false
		if (quiet) controller.ask = null
		else if (ask && mapIds.length && flowIds.length) {
			// Mind maps and flowcharts together: one question for all of it, not one per kind.
			if (!(await ask("Delete everything selected, mind maps and flowcharts included?")))
				return false
			controller.ask = null
		} else if (ask) {
			controller.ask = async (message) => {
				const yes = await ask(message)
				refused = !yes
				return yes
			}
		}
		const mark = store.historyMark()
		let ok = false
		try {
			if (mapIds.length) {
				store.select(mapIds)
				ok = await controller.mapCommand({ name: "mm.delete" })
			}
			if (flowIds.length) {
				store.select(flowIds)
				ok = (await controller.flowCommand({ name: "fl.delete" })) || ok
			}
		} finally {
			controller.ask = ask
		}
		if (refused) {
			store.select(ids)
			return false
		}
		if (rest.length) ok = store.removeItems(rest) || ok
		store.mergeHistory(mark, label)
		store.select([])
		return ok
	})()
}
