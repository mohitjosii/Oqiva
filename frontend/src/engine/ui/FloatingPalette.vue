<script setup>
// The bar at the bottom of the board: only the tools used all the time. Everything else is behind the
// + at its end. Someone who can only look gets just the tools that work for them.
import { Dropdown, Popover, Select, toast } from "frappe-ui"
import { computed, ref } from "vue"
import { IMAGE_TYPES } from "../interaction/images"
import { CONNECTOR_TOOLS, connectorToolById } from "../model/connectorTools"
import { SHAPE_TOOLS, TEXT_TOOL, toolById } from "../model/shapes"
import InsertMenu from "./InsertMenu.vue"
import TableSizePicker from "./TableSizePicker.vue"
import ToolButton from "./ToolButton.vue"

const props = defineProps({
	store: { type: Object, required: true },
	controller: { type: Object, required: true },
	aiEnabled: { type: Boolean, default: false }, // the host offers AI diagrams
})
const emit = defineEmits(["image", "ai"])

const picker = ref(null)
function picked(event) {
	for (const file of event.target.files) emit("image", file)
	event.target.value = "" // so choosing the same file again still counts
}

const state = computed(() => props.store.state)
const canvas = computed(() => props.store.canvas.value)
const readonly = computed(() => state.value.readonly)
const shapeTool = computed(() => toolById(state.value.lastShapeTool) || SHAPE_TOOLS[0])
const shapeActive = computed(() => SHAPE_TOOLS.some((tool) => tool.id === state.value.tool))

// The drawing tools share one button with a menu, like shapes and lines do.
const DRAW_TOOLS = [
	{ id: "pen", label: "Pen (P)", icon: "lucide-pen-line" },
	{ id: "highlighter", label: "Highlighter (Shift+H)", icon: "lucide-highlighter" },
	{ id: "eraser", label: "Eraser (E)", icon: "lucide-eraser" },
	{ id: "laser", label: "Laser pointer (Shift+L)", icon: "lucide-locate-fixed" },
]
const drawTool = computed(
	() => DRAW_TOOLS.find((tool) => tool.id === state.value.lastDrawTool) || DRAW_TOOLS[0],
)
const drawActive = computed(() => DRAW_TOOLS.some((tool) => tool.id === state.value.tool))
const drawOptions = computed(() => [
	{
		group: "Draw",
		items: DRAW_TOOLS.map((tool) => ({
			label: tool.label,
			icon: tool.icon,
			onClick: () => {
				state.value.lastDrawTool = tool.id
				chooseTool(tool.id)
			},
		})),
	},
	{
		group: "This board",
		items: [
			{
				label: "Hand-drawn outlines",
				icon: canvas.value.sketch ? "check" : null,
				onClick: () =>
					props.store.setCanvas({ sketch: !canvas.value.sketch }, "Drawing style"),
			},
		],
	},
])

const lineTool = computed(
	() => connectorToolById(state.value.lastConnectorTool) || CONNECTOR_TOOLS[0],
)
const lineActive = computed(() => CONNECTOR_TOOLS.some((tool) => tool.id === state.value.tool))
const lineOptions = computed(() =>
	CONNECTOR_TOOLS.map((tool) => ({
		label: tool.label,
		icon: tool.icon,
		onClick: () => {
			state.value.lastConnectorTool = tool.id
			chooseTool(tool.id)
		},
	})),
)

const chooseComment = () => chooseTool(state.value.tool === "comment" ? "select" : "comment")

// How to carry on typing in a new diagram, told once a visit: after that it is only in the way.
const told = new Set()
function tellOnce(message) {
	if (told.has(message)) return
	told.add(message)
	toast.info(message)
}

// A new mind map in the middle of the screen, its central idea ready to type over.
function newMap() {
	chooseTool("select") // a tool picked before it would be in the way of typing
	props.controller.mapCommand({ name: "mm.new" })
	tellOnce("Type its name, then Tab adds a branch and Enter a sibling.")
}

// A new flowchart (Start, a step and End, joined) below the rest of the board, ready to type over.
function newFlowchart() {
	chooseTool("select")
	props.controller.flowCommand({ name: "fl.new" })
	tellOnce("Type the step, then Enter adds the next one. D adds a decision.")
}

function chooseTable({ rows, cols }) {
	state.value.toolOptions.tableRows = rows
	state.value.toolOptions.tableCols = cols
	chooseTool("table")
}

function chooseTool(id) {
	props.controller.cancel()
	state.value.tool = id
}

const shapeOptions = computed(() => [
	...SHAPE_TOOLS.map((tool) => ({
		label: tool.label,
		icon: tool.icon,
		onClick: () => {
			state.value.lastShapeTool = tool.id
			chooseTool(tool.id)
		},
	})),
])

const sideOptions = Array.from({ length: 10 }, (_, i) => ({
	label: `${i + 3} sides`,
	value: i + 3,
}))
</script>

<template>
	<div
		class="absolute bottom-4 left-1/2 z-10 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 items-center gap-1 overflow-x-auto rounded-2xl border border-outline-gray-2 bg-surface-white p-1.5 shadow-lg"
		role="toolbar"
		aria-label="Board tools"
		data-print="hide"
		data-testid="palette"
		@pointerdown.stop
		@dblclick.stop
		@wheel.stop
	>
		<ToolButton
			large
			icon="mouse-pointer"
			title="Select (V)"
			:active="state.tool === 'select'"
			@click="chooseTool('select')"
		/>
		<ToolButton
			large
			icon="lucide-hand"
			title="Hand (H)"
			:active="state.tool === 'hand'"
			@click="chooseTool('hand')"
		/>
		<!-- a viewer cannot draw, but can still point with the laser -->
		<ToolButton
			v-if="readonly"
			large
			icon="lucide-locate-fixed"
			title="Laser pointer (Shift+L)"
			:active="state.tool === 'laser'"
			data-testid="laser-tool"
			@click="chooseTool(state.tool === 'laser' ? 'select' : 'laser')"
		/>
		<template v-if="!readonly">
			<span class="mx-1 h-7 w-px shrink-0 bg-outline-gray-2" aria-hidden="true" />
			<Dropdown :options="drawOptions">
				<ToolButton
					large
					:icon="drawTool.icon"
					caret
					title="Draw: pen, highlighter, eraser, laser"
					:active="drawActive"
					data-testid="draw-button"
				/>
			</Dropdown>
			<ToolButton
				large
				icon="lucide-sticky-note"
				title="Sticky note (N)"
				:active="state.tool === 'note'"
				data-testid="note-tool"
				@click="chooseTool(state.tool === 'note' ? 'select' : 'note')"
			/>
			<Dropdown :options="shapeOptions">
				<ToolButton
					large
					:icon="shapeTool.icon"
					caret
					title="Shapes"
					:active="shapeActive"
				/>
			</Dropdown>
			<Select
				v-if="state.tool === 'polygon'"
				v-model="state.toolOptions.sides"
				class="w-28 shrink-0"
				:options="sideOptions"
				aria-label="Polygon sides"
			/>
			<Dropdown :options="lineOptions">
				<ToolButton
					large
					:icon="lineTool.icon"
					caret
					title="Lines and arrows (L)"
					:active="lineActive"
					data-testid="lines-button"
				/>
			</Dropdown>
			<span class="mx-1 h-7 w-px shrink-0 bg-outline-gray-2" aria-hidden="true" />
			<ToolButton
				large
				:icon="TEXT_TOOL.icon"
				title="Text box (T)"
				:active="state.tool === 'text'"
				@click="chooseTool('text')"
			/>
			<ToolButton
				large
				icon="lucide-frame"
				title="Section (F)"
				:active="state.tool === 'frame'"
				data-testid="frame-tool"
				@click="chooseTool(state.tool === 'frame' ? 'select' : 'frame')"
			/>
			<Popover placement="top" :offset="14">
				<template #target="{ togglePopover }">
					<ToolButton
						large
						icon="lucide-table"
						title="Table"
						:active="state.tool === 'table'"
						data-testid="table-button"
						@click="togglePopover()"
					/>
				</template>
				<template #body-main="{ close }">
					<div class="p-3">
						<TableSizePicker
							@pick="
								(size) => {
									chooseTable(size)
									close()
								}
							"
						/>
					</div>
				</template>
			</Popover>
			<ToolButton
				large
				icon="lucide-network"
				title="New mind map (M)"
				data-testid="mindmap-tool"
				@click="newMap"
			/>
			<ToolButton
				large
				icon="lucide-workflow"
				title="New flowchart (Shift+F)"
				data-testid="flowchart-tool"
				@click="newFlowchart"
			/>
		</template>
		<ToolButton
			v-if="state.canComment"
			large
			icon="message-circle"
			title="Comment (C)"
			:active="state.tool === 'comment'"
			data-testid="comment-tool"
			@click="chooseComment"
		/>
		<template v-if="!readonly">
			<InsertMenu
				:ai-enabled="aiEnabled"
				@picture="picker.click()"
				@icon="(choice) => controller.placeIcon(choice)"
				@library="state.libraryOpen = true"
				@ai="emit('ai')"
			/>
			<input
				ref="picker"
				type="file"
				multiple
				class="hidden"
				:accept="IMAGE_TYPES.join(',')"
				aria-label="Choose pictures"
				data-testid="picture-input"
				@change="picked"
			/>
		</template>
	</div>
</template>
