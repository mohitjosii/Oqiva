<script setup>
// The two small cards in the bottom corners: undo and redo on the left, zoom and help on the right.
// On narrower screens they sit just above the toolbar instead of beside it.
import { Dropdown } from "frappe-ui"
import { computed, nextTick } from "vue"
import { fitBounds } from "../geometry/viewport"
import { fitView, setViewport, zoomIn, zoomOut, zoomTo } from "../interaction/view"
import HelpMenu from "./HelpMenu.vue"
import ToolButton from "./ToolButton.vue"

const props = defineProps({ store: { type: Object, required: true } })
const emit = defineEmits(["shortcuts", "tips"])

const state = computed(() => props.store.state)
const percent = computed(() => Math.round(state.value.viewport.scale * 100))

// Frames are the board's sections: the zoom menu can jump to one.
const frames = computed(() => props.store.objects.value.filter((o) => o.kind === "frame"))
function goTo(frame) {
	const box = { x: frame.x, y: frame.y - 28, w: frame.w, h: frame.h + 28 }
	setViewport(props.store, fitBounds(box, state.value.size, { padding: 80, maxScale: 1.5 }))
	props.store.select([frame.id])
}

const zoomOptions = computed(() => [
	{
		group: "Zoom",
		items: [
			{ label: "Fit everything", onClick: () => fitView(props.store) },
			...[0.5, 1, 2].map((scale) => ({
				label: `${scale * 100}%`,
				onClick: () => zoomTo(props.store, scale),
			})),
			{
				label: state.value.minimap ? "Hide the map" : "Show the map",
				onClick: () => (state.value.minimap = !state.value.minimap),
			},
		],
	},
	...(frames.value.length
		? [
				{
					group: "Go to section",
					items: frames.value.map((frame) => ({
						label: frame.name || "Untitled section",
						onClick: () => goTo(frame),
					})),
				},
			]
		: []),
])

// Undo from the button while text is being typed: the typing is finished (and saved as its own
// step) first, so undo acts on a closed editor rather than under an open one.
async function historyStep(kind) {
	const s = props.store.state
	if (s.editingId || s.editingNodeId || s.editingFlowId) {
		document.activeElement?.blur?.()
		s.editingId = null
		await nextTick()
	}
	if (kind === "undo") props.store.undo()
	else props.store.redo()
}

const CARD =
	"absolute bottom-20 z-10 flex items-center gap-0.5 rounded-xl border border-outline-gray-2 bg-surface-white p-1 shadow-md lg:bottom-4"
</script>

<template>
	<div
		v-if="!state.readonly"
		:class="CARD"
		class="left-3"
		role="group"
		aria-label="Undo and redo"
		data-print="hide"
		data-testid="history-controls"
		@pointerdown.stop
		@dblclick.stop
		@wheel.stop
	>
		<ToolButton
			icon="corner-up-left"
			title="Undo"
			:disabled="!store.canUndo"
			@click="historyStep('undo')"
		/>
		<ToolButton
			icon="corner-up-right"
			title="Redo"
			:disabled="!store.canRedo"
			@click="historyStep('redo')"
		/>
	</div>
	<div
		:class="CARD"
		class="right-3"
		role="group"
		aria-label="Zoom and help"
		data-print="hide"
		data-testid="view-controls"
		@pointerdown.stop
		@dblclick.stop
		@wheel.stop
	>
		<ToolButton icon="minus" title="Zoom out" @click="zoomOut(store)" />
		<Dropdown :options="zoomOptions" placement="right">
			<ToolButton
				:label="`${percent}%`"
				title="Zoom, map and sections"
				data-testid="zoom-level"
			/>
		</Dropdown>
		<ToolButton icon="plus" title="Zoom in" @click="zoomIn(store)" />
		<HelpMenu @shortcuts="emit('shortcuts')" @tips="emit('tips')" />
	</div>
</template>
