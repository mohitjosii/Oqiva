// Things a person can start and then walk away from: a comment not yet written, the menu that asks
// for the next step, a format waiting to be painted, a tool, an open panel. Each is a flag in the
// store that something draws, so each must go when it stops making sense, or it stays on the board
// as a mark that does nothing. All of those rules are here, in one place, rather than in every
// button that can end one.

import { effectScope, watch } from "vue"
import { pinPosition } from "../comments/model"

// The tools a person who may only look can hold.
export const toolAllowed = (state, tool = state.tool) =>
	!state.readonly ||
	["select", "hand", "laser"].includes(tool) ||
	(tool === "comment" && state.canComment)

// Lets go of a comment that has no words yet. One with words is kept: its marker reopens it.
export function dropEmptyDraft(store) {
	const { state } = store
	if (!state.commentDraft || state.commentText.trim()) return false
	state.commentDraft = null
	state.commentText = ""
	return true
}

export function watchLooseEnds(store, controller) {
	const { state } = store
	const scope = effectScope(true)
	scope.run(() => {
		// ----- a comment being written -----
		watch(
			() => state.commentsOpen,
			(open) => {
				if (open) return
				dropEmptyDraft(store)
				state.openThread = null // its marker is only lit while it is being read
			},
		)
		watch(
			() => state.canComment,
			(may) => {
				if (may) return
				state.commentDraft = null
				state.commentText = ""
			},
		)
		// The shape it was about is gone (deleted here or by someone else): words already typed stay,
		// at the place where the shape was.
		let last = null
		watch(
			() => {
				const draft = state.commentDraft
				if (draft?.anchor_type !== "shape") return null
				const object = store.getObject(draft.shape_id)
				return object ? pinPosition(draft, new Map([[object.id, object]])) : "gone"
			},
			(spot) => {
				if (spot !== "gone") return (last = spot)
				if (dropEmptyDraft(store)) return
				state.commentDraft = last
					? { anchor_type: "point", x: Math.round(last.x), y: Math.round(last.y) }
					: null
			},
			{ immediate: true },
		)

		// ----- another tool, or no right to edit any more -----
		watch(
			() => state.tool,
			(tool) => {
				if (tool !== "eraser") state.eraser = null
				if (tool !== "laser") state.laser = null
				if (tool === "select") return
				dropEmptyDraft(store)
				state.painter = null
				state.flowPicker = null
				state.editingId = null
				state.editingNodeId = null
				state.editingFlowId = null
			},
		)
		watch(
			() => [state.readonly, state.canComment],
			([readonly]) => {
				if (!toolAllowed(state)) {
					controller.cancel()
					state.tool = "select"
				}
				if (!readonly) return (state.viewCollapsed = {})
				if (controller.drag && controller.drag.type !== "pan") controller.cancel()
				state.painter = null
				state.flowPicker = null
				state.libraryOpen = false
				state.editingId = null
				state.editingNodeId = null
				state.editingFlowId = null
			},
		)

		// ----- the menu beside a flowchart step's plus -----
		// It is drawn at a place on the screen, so it goes when the view moves or its step does.
		watch(
			() => [
				state.viewport,
				state.flowPicker && Boolean(store.getFlowNode(state.flowPicker.from)),
				state.flowPicker && state.selection.includes(state.flowPicker.from),
			],
			([view, exists, selected], [before]) => {
				if (state.flowPicker && (view !== before || !exists || !selected))
					state.flowPicker = null
			},
		)

		// ----- the outline of a map that is no longer there -----
		watch(
			() => store.maps.value.length,
			(maps) => {
				if (!maps) state.outlineOpen = false
			},
		)
		watch(
			() => state.selection.length,
			(some) => {
				if (!some) state.focusBranch = false
			},
		)
	})
	return () => scope.stop()
}
