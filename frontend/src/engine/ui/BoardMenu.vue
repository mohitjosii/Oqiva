<script setup>
// The menu of a right-click on the board (a long press on a touch screen): what can be done with the
// thing under the pointer, or with the board when nothing is there. Every entry runs the same command
// as its key or its button, so it teaches the shortcut as well.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from "vue"

const props = defineProps({
	store: { type: Object, required: true },
	at: { type: Object, default: null }, // {x, y} on the board's screen, or null when closed
	canPaste: { type: Boolean, default: false },
})
const emit = defineEmits(["close", "command", "arrange", "comment", "paste"])

const state = computed(() => props.store.state)
const box = ref(null)
const size = ref({ w: 0, h: 0 })

const groups = computed(() => {
	const s = state.value
	const some = s.selection.length > 0
	const edit = !s.readonly
	const shapes = props.store.selectedObjects().length + props.store.selectedConnectors().length
	const command = (name, label, key, extra = {}) => ({
		name,
		label,
		key,
		run: () => emit("command", { name }),
		...extra,
	})
	return [
		[
			some && edit && command("cut", "Cut", "Ctrl+X"),
			some && command("copy", "Copy", "Ctrl+C"),
			edit &&
				props.canPaste && {
					name: "paste",
					label: "Paste",
					key: "Ctrl+V",
					run: () => emit("paste"),
				},
			some && edit && command("duplicate", "Duplicate", "Ctrl+D"),
		],
		[
			shapes > 0 &&
				edit && {
					name: "front",
					label: "Bring to front",
					run: () => emit("arrange", "front"),
				},
			shapes > 0 &&
				edit && { name: "back", label: "Send to back", run: () => emit("arrange", "back") },
		],
		[
			s.canComment && {
				name: "comment",
				label: "Add a comment here",
				key: "C",
				run: () => emit("comment"),
			},
		],
		[
			!some && command("selectAll", "Select all", "Ctrl+A"),
			!some && command("fit", "Fit everything", "Shift+1"),
		],
		[some && edit && command("delete", "Delete", "Del", { danger: true })],
	]
		.map((group) => group.filter(Boolean))
		.filter((group) => group.length)
})

// Kept on screen: it opens to the other side of the pointer near the right and bottom edges.
const style = computed(() => {
	if (!props.at) return {}
	const { width, height } = state.value.size
	const { w, h } = size.value
	const left = props.at.x + w + 8 > width ? props.at.x - w : props.at.x
	const top = props.at.y + h + 8 > height ? props.at.y - h : props.at.y
	return {
		left: `${Math.max(8, Math.min(left, width - w - 8))}px`,
		top: `${Math.max(8, Math.min(top, height - h - 8))}px`,
		visibility: w ? "visible" : "hidden",
	}
})

let before = null // what had the keyboard, to give it back
watch(
	() => props.at,
	async (at) => {
		if (!at) {
			if (before?.isConnected) before.focus?.()
			before = null
			return
		}
		before ||= document.activeElement
		size.value = { w: 0, h: 0 }
		await nextTick()
		if (!box.value) return
		size.value = { w: box.value.offsetWidth, h: box.value.offsetHeight }
		await nextTick()
		box.value?.focus()
	},
)

function choose(item) {
	item.run() // before closing, while the place of the menu is still known
	emit("close")
}

function onKey(event) {
	const items = [...box.value.querySelectorAll('[role="menuitem"]')]
	const at = items.indexOf(document.activeElement)
	const go = { ArrowDown: at + 1, ArrowUp: at < 0 ? items.length - 1 : at - 1, Home: 0, End: -1 }
	if (event.key in go) items.at(go[event.key] % items.length)?.focus()
	else if (event.key === "Escape" || event.key === "Tab") emit("close")
	else return
	event.preventDefault()
	event.stopPropagation()
}

const outside = (event) => {
	if (props.at && !box.value?.contains(event.target)) emit("close")
}
const close = () => props.at && emit("close")
onMounted(() => {
	window.addEventListener("pointerdown", outside, true)
	window.addEventListener("blur", close)
})
onBeforeUnmount(() => {
	window.removeEventListener("pointerdown", outside, true)
	window.removeEventListener("blur", close)
})
watch(() => state.value.viewport, close)
</script>

<template>
	<div
		v-if="at"
		ref="box"
		class="absolute z-30 w-52 rounded-xl border border-outline-gray-2 bg-surface-white p-1 text-sm shadow-lg focus:outline-none"
		:style="style"
		role="menu"
		tabindex="-1"
		aria-label="Board menu"
		data-testid="board-menu"
		data-dismissable-layer
		data-state="open"
		data-print="hide"
		@keydown="onKey"
		@contextmenu.prevent
	>
		<div
			v-for="(group, g) in groups"
			:key="g"
			role="group"
			:class="g ? 'mt-1 border-t border-outline-gray-1 pt-1' : ''"
		>
			<button
				v-for="item in group"
				:key="item.name"
				type="button"
				role="menuitem"
				class="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left hover:bg-surface-gray-2 focus-visible:bg-surface-gray-2 focus-visible:outline-none"
				:class="item.danger ? 'text-red-600' : 'text-ink-gray-8'"
				:data-testid="`board-menu-${item.name}`"
				@click="choose(item)"
			>
				{{ item.label }}
				<span v-if="item.key" class="text-xs text-ink-gray-5">{{ item.key }}</span>
			</button>
		</div>
	</div>
</template>
