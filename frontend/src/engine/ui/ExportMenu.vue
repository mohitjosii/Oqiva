<script setup>
// The Export button at the top right of the board: the whole board or just the selection, as
// a picture, SVG or PDF, or sent to the printer.
import { Dropdown } from "frappe-ui"
import { computed } from "vue"
import ToolButton from "./ToolButton.vue"

const props = defineProps({ store: { type: Object, required: true } })
const emit = defineEmits(["export"])

const state = computed(() => props.store.state)
const hasSelection = computed(() => state.value.selection.length > 0)

const formats = (scope) => [
	{ label: "PNG", icon: "image", onClick: () => emit("export", { format: "png", scope }) },
	{
		label: "PNG, double size",
		icon: "image",
		onClick: () => emit("export", { format: "png", scope, scale: 2 }),
	},
	{ label: "JPEG", icon: "image", onClick: () => emit("export", { format: "jpeg", scope }) },
	{ label: "SVG", icon: "code", onClick: () => emit("export", { format: "svg", scope }) },
	{ label: "PDF", icon: "file-text", onClick: () => emit("export", { format: "pdf", scope }) },
]

const options = computed(() => [
	{ group: "Export the whole board", items: formats("board") },
	...(hasSelection.value ? [{ group: "Export the selection", items: formats("selection") }] : []),
	{
		group: "Keep or move this board",
		items: [
			{
				label: "Board file (.oqiva.json)",
				icon: "file",
				onClick: () => emit("export", { format: "json", scope: "board" }),
			},
		],
	},
	{
		group: "Paper",
		items: [
			{
				label: "Print…",
				icon: "printer",
				onClick: () => emit("export", { format: "print", scope: "board" }),
			},
		],
	},
])
</script>

<template>
	<Teleport to="#board-actions">
		<Dropdown :options="options" placement="right">
			<ToolButton
				icon="download"
				title="Export or print this board"
				:disabled="state.exporting"
				:aria-busy="state.exporting"
				data-testid="export-button"
			/>
		</Dropdown>
	</Teleport>
</template>
