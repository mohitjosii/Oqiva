// Undo and redo. An entry is one user action: the operations that redo it, and the ones
// that undo it, both in the order they were applied (undo runs them backwards). Entries
// hold document operations only, never layout or pointer positions.

export const HISTORY_LIMIT = 100
const COALESCE_WINDOW_MS = 800

export class History {
	constructor(limit = HISTORY_LIMIT) {
		this.limit = limit
		this.undoStack = []
		this.redoStack = []
	}

	get canUndo() {
		return this.undoStack.length > 0
	}

	get canRedo() {
		return this.redoStack.length > 0
	}

	// Entries with the same ``coalesce`` key, close together in time, become one step: ten
	// presses of an arrow key move a shape ten pixels and undo in one go.
	push(entry, now = Date.now()) {
		this.redoStack.length = 0
		const last = this.undoStack[this.undoStack.length - 1]
		if (
			entry.coalesce &&
			last &&
			last.coalesce === entry.coalesce &&
			now - last.at <= COALESCE_WINDOW_MS
		) {
			last.redo = last.redo.concat(entry.redo)
			last.undo = last.undo.concat(entry.undo)
			last.at = now
			return
		}
		this.undoStack.push({ ...entry, at: now })
		if (this.undoStack.length > this.limit) this.undoStack.shift()
	}

	// Where the history stands now, so the steps one command makes after this can be merged.
	mark() {
		return { top: this.undoStack[this.undoStack.length - 1] || null }
	}

	// The steps pushed since ``mark`` become one step (one Delete over several kinds of thing, or
	// over several charts, is undone with one Ctrl+Z). False when there was nothing to merge.
	mergeSince(mark, label) {
		const start = mark.top ? this.undoStack.lastIndexOf(mark.top) + 1 : 0
		if (mark.top && start === 0) return false // the mark fell off the end of the history
		if (this.undoStack.length - start < 2) return false
		const parts = this.undoStack.splice(start)
		this.undoStack.push({
			...parts[0],
			label: label || parts[0].label,
			redo: parts.flatMap((part) => part.redo),
			undo: parts.flatMap((part) => part.undo),
			selectUndo: [...new Set(parts.flatMap((part) => part.selectUndo || []))],
			selectRedo: parts[parts.length - 1].selectRedo,
			coalesce: undefined,
			at: parts[parts.length - 1].at,
		})
		return true
	}

	takeUndo() {
		const entry = this.undoStack.pop()
		if (entry) this.redoStack.push(entry)
		return entry || null
	}

	takeRedo() {
		const entry = this.redoStack.pop()
		if (entry) this.undoStack.push(entry)
		return entry || null
	}

	clear() {
		this.undoStack.length = 0
		this.redoStack.length = 0
	}
}
