// frappe-ui's dialogs have a close button that is only an "x" icon, with no name a screen reader can say.
// Every dialog in the app is one of them, so this names that button for all of them, as each opens,
// and puts the keyboard where it is useful.

const CLOSE_LABEL = "Close"

function nameCloseButtons(root) {
	const dialogs = root.matches?.("[role='dialog']")
		? [root]
		: [...(root.querySelectorAll?.("[role='dialog']") ?? [])]
	for (const dialog of dialogs)
		for (const button of dialog.querySelectorAll("button")) {
			const named =
				button.textContent.trim() ||
				button.getAttribute("aria-label") ||
				button.getAttribute("title")
			if (!named && button.querySelector("svg"))
				button.setAttribute("aria-label", CLOSE_LABEL)
		}
}

// A dialog gives the keyboard to its first button, which is that "x": Enter would then close a "Delete
// this?" question instead of answering it. So it goes to what the dialog is for: the first box to fill
// in, or the one button that answers. A dialog that already chose its own place is left alone.
const FIELD =
	"input:not([type='hidden'], [type='checkbox'], [type='radio'], [readonly], :disabled), textarea:not([readonly], :disabled)"

function focusPurpose(dialog) {
	const close = [...dialog.querySelectorAll("button")].find(
		(button) => button.getAttribute("aria-label") === CLOSE_LABEL,
	)
	const active = document.activeElement
	if (!close || (active !== close && active !== dialog && active !== document.body)) return
	const field = dialog.querySelector(FIELD)
	if (field) {
		// on a phone this would open the on-screen keyboard over the dialog
		if (!window.matchMedia?.("(pointer: coarse)").matches) field.focus()
		return
	}
	const answers = [...dialog.querySelectorAll("button:not(:disabled)")].filter((b) => b !== close)
	if (answers.length === 1) answers[0].focus()
}

// The Enter that opened a question, still held down, must not answer it as well.
const ignoreHeldEnter = (event) => event.repeat && event.key === "Enter" && event.preventDefault()

function dialogOpened(node) {
	const dialog = node.closest?.("[role='dialog']") ?? node.querySelector?.("[role='dialog']")
	if (!dialog || dialog.dataset.focusChecked) return
	dialog.dataset.focusChecked = "true"
	dialog.addEventListener("keydown", ignoreHeldEnter)
	setTimeout(() => dialog.isConnected && focusPurpose(dialog)) // after the dialog's own choice
}

export function labelDialogButtons(target = document.body) {
	if (typeof MutationObserver === "undefined") return null
	const observer = new MutationObserver((records) => {
		for (const record of records)
			for (const node of record.addedNodes)
				if (node.nodeType === 1) {
					nameCloseButtons(node)
					dialogOpened(node)
				}
	})
	observer.observe(target, { childList: true, subtree: true })
	nameCloseButtons(target)
	return observer
}
