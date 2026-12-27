// Copy, cut and paste inside Oqiva. What is copied is held in memory (so it survives moving
// between boards in one tab) and pasted back with fresh ids, +10 units further each time. A
// connector comes along only when both its ends are copied too (store/clone.js).

import { takeDiagrams } from "../store/diagrams"
import { plainText } from "../text/richText"
import { outlineToText } from "../modes/mindmap/outline"
import { copyText } from "../../utils/clipboard"

const OFFSET = 10
let held = null // {objects, connectors, diagrams, pastes, text, onClipboard}
let ownOutline = null // the outline text our last copy of mind map nodes put on the clipboard

// True for text that came from copying mind map nodes here, even a single node (one line).
export const isOwnOutline = (text) => Boolean(ownOutline) && text?.trim() === ownOutline.trim()

export const hasClipboard = () => Boolean(held)
export const clearClipboard = () => {
	held = null
}

const tidy = (text) =>
	String(text ?? "")
		.replace(/\s+/g, " ")
		.trim()

// The words in what was copied. They go on the computer's clipboard, so the copy can be pasted in a
// mail or a document too, and so a later copy made somewhere else is seen as the newer one.
function wordsOf({ objects, diagrams }) {
	const words = [
		...objects.map((o) => (o.kind === "frame" ? o.name : plainText(o.text))),
		...objects.flatMap((o) => (o.table?.cells || []).flat().map(plainText)),
		...diagrams.flows.flatMap((flow) => flow.nodes.map((n) => n.text)),
		...diagrams.branches.flatMap((branch) => branch.nodes.map((n) => n.text)),
	]
	return words.filter((w) => w?.trim()).join("\n") || "Oqiva"
}

// True when what would be pasted is what was last copied here: ``text`` is what the computer's
// clipboard holds. If our copy could not be put there, it cannot tell, and ours is used.
export const isOwnCopy = (text) =>
	Boolean(held) && (!held.onClipboard || !tidy(text) || tidy(text) === tidy(held.text))

export const ownOutlineText = () => ownOutline

// Copies the selection. Returns false when nothing is selected.
export function copySelection(store) {
	const ids = store.state.selection
	if (!ids.length) return false
	const snapshot = store.cloneItems(ids, 0)
	const diagrams = takeDiagrams(store, ids)
	if (!snapshot.objects.length && !snapshot.connectors.length && !diagrams.flows.length) {
		// Only mind map nodes: they go to the clipboard as an outline, which pastes back as branches
		// (under a selected node) or as a new map. The last copy of shapes is forgotten, so the next
		// paste does not bring those back.
		held = null
		return copyNodes(store)
	}
	const copy = { ...snapshot, diagrams, pastes: 0, onClipboard: false }
	copy.text = wordsOf(copy)
	held = copy
	ownOutline = null
	Promise.resolve(copyText(copy.text)).then((ok) => (copy.onClipboard = Boolean(ok)))
	return true
}

function copyNodes(store) {
	const nodes = store.selectedNodes?.() ?? []
	if (!nodes.length) return false
	const picked = new Set(nodes.map((n) => n.id))
	const text = nodes
		.filter((n) => {
			const all = store.nodesOfMap(n.mapId)
			for (
				let p = all.find((x) => x.id === n.parentId);
				p;
				p = all.find((x) => x.id === p.parentId)
			)
				if (picked.has(p.id)) return false
			return true
		})
		.map((n) => outlineToText(store.nodesOfMap(n.mapId), n.id))
		.join("\n")
	if (!text) return false
	ownOutline = text
	copyText(text) // also works on a plain http site, which has no navigator.clipboard
	return true
}

// Puts a copy on the board, selected. Returns the new ids, or [] when it could not.
export function pasteClipboard(store) {
	if (!held || store.state.readonly) return []
	held.pastes += 1
	const ids = store.placeCopies(held, OFFSET * held.pastes)
	if (!ids.length) held.pastes -= 1
	return ids
}
