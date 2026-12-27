<script setup>
// The drawing surface: grid, page, objects (only those on screen), selection and previews.
// It forwards pointer events to the controller and holds no document logic of its own.
import { computed, onBeforeUnmount, onMounted, ref } from "vue"
import { objectBounds, rectsIntersect } from "../geometry/bounds"
import { isTypingTarget } from "../interaction/keymap"
import { connectorPath, pathBounds, resolveConnectors } from "../geometry/connectors"
import { visibleRect } from "../geometry/viewport"
import { createConnector, createObject, createTable } from "../model/factories"
import { pageSize } from "../model/schema"
import ConnectorView from "./ConnectorView.vue"
import ShapeView from "./ShapeView.vue"
import SelectionOverlay from "./SelectionOverlay.vue"
import FlowchartLayer from "./FlowchartLayer.vue"
import InkLayer from "./InkLayer.vue"
import MindMapLayer from "./MindMapLayer.vue"

const props = defineProps({
	store: { type: Object, required: true },
	controller: { type: Object, required: true },
	fonts: { type: Number, default: 0 },
})
const emit = defineEmits(["files", "menu"])

const root = ref(null)
const state = computed(() => props.store.state)
const canvas = computed(() => props.store.canvas.value)
const viewport = computed(() => state.value.viewport)

const DETAIL_SCALE = 0.35 // below this the shapes are drawn without text
const CULL_MARGIN_PX = 120
const PAGE_BG = "#e9ebef"
const CANVAS_BG = "#f5f5f5" // the infinite board, unless it was given a colour of its own
const GRID_DOT = "#c3c8d0"
const GRID_SPACING = 20

let observer = null
let frame = 0
let lastFrame = 0
// Scrolls the view while something is dragged near its edge. One frame loop, doing nothing
// unless a drag is under way.
function tick(now) {
	if (lastFrame) props.controller.autoPanTick(Math.min(now - lastFrame, 50))
	lastFrame = now
	frame = requestAnimationFrame(tick)
}
onMounted(() => {
	frame = requestAnimationFrame(tick)
	props.controller.bounds = () => root.value.getBoundingClientRect()
	observer = new ResizeObserver(([entry]) => {
		const { width, height } = entry.contentRect
		state.value.size = { width, height }
	})
	observer.observe(root.value)
	const box = root.value.getBoundingClientRect()
	state.value.size = { width: box.width, height: box.height }
})
onBeforeUnmount(() => {
	observer?.disconnect()
	cancelAnimationFrame(frame)
})

// Only objects that touch the screen are mounted, which is what keeps big boards smooth.
const cullArea = computed(() => {
	const view = visibleRect(viewport.value, state.value.size)
	const margin = CULL_MARGIN_PX / viewport.value.scale
	return {
		x: view.x - margin,
		y: view.y - margin,
		w: view.w + margin * 2,
		h: view.h + margin * 2,
	}
})
const sketch = computed(() => canvas.value.sketch === true)
// An eraser sweep in progress hides the strokes it is cutting (InkLayer draws what is left of them).
const visible = computed(() => {
	const hidden = state.value.erasePending?.hide
	return props.store.objects.value.filter(
		(object) =>
			!(hidden && hidden.has(object.id)) &&
			rectsIntersect(objectBounds(object), cullArea.value),
	)
})

// Lines on screen, each with its worked-out path.
const paths = computed(() => props.controller.paths.value)
const visibleConnectors = computed(() =>
	props.store.connectors.value.filter((connector) => {
		const path = paths.value.get(connector.id)
		return path && rectsIntersect(pathBounds(path), cullArea.value)
	}),
)

// The line being drawn, shown dashed until it is let go.
const previewConnector = computed(() => {
	const preview = state.value.connectorPreview
	if (!preview) return null
	const connector = {
		...createConnector({ ...preview, theme: props.store.theme.value.preset, z: 0 }),
		id: "preview",
		style: { stroke: "#2563eb", strokeWidth: 2, dash: "dashed", opacity: 0.9 },
	}
	const byId = new Map(props.store.objects.value.map((object) => [object.id, object]))
	const resolved = resolveConnectors([connector], byId).get("preview")
	return resolved ? { connector, path: connectorPath(connector, resolved) } : null
})

const worldTransform = computed(
	() => `translate(${viewport.value.x} ${viewport.value.y}) scale(${viewport.value.scale})`,
)
const detail = computed(() => viewport.value.scale >= DETAIL_SCALE)
const preset = computed(() => canvas.value.mode === "preset")
const page = computed(() => pageSize(canvas.value))
const pageFill = computed(() => canvas.value.background || (preset.value ? "#ffffff" : CANVAS_BG))

// The dots are always there. Zoomed far out, only every second (fourth, eighth…) one is drawn, so
// they never run together.
const gridSpacing = computed(() => {
	let spacing = GRID_SPACING * viewport.value.scale
	while (spacing < 14) spacing *= 2
	return spacing
})
// In a preset canvas the grid covers only the page; otherwise it fills the screen.
const gridArea = computed(() => {
	if (!preset.value) return { x: 0, y: 0, width: "100%", height: "100%" }
	const s = viewport.value.scale
	return {
		x: viewport.value.x,
		y: viewport.value.y,
		width: page.value.width * s,
		height: page.value.height * s,
	}
})

const previewObject = computed(() => {
	const preview = state.value.preview
	if (!preview) return null
	if (preview.tool === "table") {
		const { tableRows: rows, tableCols: cols } = state.value.toolOptions
		const table = createTable({
			rows,
			cols,
			rect: preview.rect,
			theme: props.store.theme.value.preset,
			z: 0,
		})
		return { ...table, id: "preview", style: { ...table.style, fill: null, dash: "dashed" } }
	}
	const toolId = preview.tool === "note" || preview.tool === "frame" ? "rectangle" : preview.tool
	const object = createObject(toolId, preview.rect, {
		theme: props.store.theme.value.preset,
		z: 0,
		sides: state.value.toolOptions.sides,
	})
	return {
		...object,
		id: "preview",
		text: null,
		style: { ...object.style, fill: null, dash: "dashed" },
	}
})

const cursor = computed(() => props.controller.cursor)

// Pressing on the board must not take the keyboard focus away from a field being typed in (a node
// just made by the plus button is being typed in), so the press does not move focus; the fields
// themselves, and rich text, still take it as usual.
function keepFocus(event) {
	const target = event.target
	if (isTypingTarget(target) || target.closest?.("[contenteditable]")) return
	event.preventDefault()
	// A menu of the selection bar left open would keep the keyboard (Delete, Ctrl+Z) for itself:
	// pressing the board closes it, as Escape would.
	// (A press inside such a layer, the flowchart's type picker for one, is a choice in it: left alone.)
	if (
		!target.closest?.("[data-dismissable-layer]") &&
		document.querySelector('[data-dismissable-layer][data-state="open"]')
	)
		document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }))
	// A side field (a link address, a note, a font size) or a button loses the focus when the board is
	// pressed: otherwise Delete, Ctrl+Z, Enter and Tab keep going to it and the board seems to ignore
	// them.
	const active = document.activeElement
	const s = state.value
	if (active && active !== document.body && !s.editingId && !s.editingNodeId && !s.editingFlowId)
		active.blur()
}

function pointerDown(event) {
	if (event.button === 1) event.preventDefault()
	root.value.setPointerCapture?.(event.pointerId)
	props.controller.pointerDown(event)
}
// Right-click, or a long press on a touch screen. Text being typed keeps the browser's own menu
// (paste, spelling).
function contextMenu(event) {
	if (isTypingTarget(event.target) || event.target.closest?.("[contenteditable]")) return
	event.preventDefault()
	emit("menu", event)
}
function drop(event) {
	const files = [...(event.dataTransfer?.files || [])]
	if (files.length && !state.value.readonly)
		emit("files", files, props.controller.boardPoint(event))
}
function pointerUp(event) {
	root.value.releasePointerCapture?.(event.pointerId)
	props.controller.pointerUp(event)
}
</script>

<template>
	<div
		ref="root"
		class="absolute inset-0 select-none overflow-hidden touch-none"
		:style="{ cursor, backgroundColor: preset ? PAGE_BG : pageFill }"
		data-testid="board-canvas"
		role="application"
		aria-label="Board canvas. Press the question mark key for keyboard shortcuts."
		@mousedown="keepFocus"
		@pointerdown="pointerDown"
		@pointermove="controller.pointerMove($event)"
		@pointerup="pointerUp"
		@pointerleave="controller.leave()"
		@pointercancel="controller.pointerCancel($event)"
		@dblclick="controller.doubleClick($event)"
		@wheel.prevent="controller.wheel($event)"
		@contextmenu="contextMenu"
		@dragover.prevent
		@drop.prevent="drop"
	>
		<svg class="absolute inset-0 h-full w-full" xmlns="http://www.w3.org/2000/svg">
			<defs>
				<pattern
					id="oqiva-grid"
					patternUnits="userSpaceOnUse"
					:width="gridSpacing"
					:height="gridSpacing"
					:x="viewport.x"
					:y="viewport.y"
				>
					<circle :cx="1" :cy="1" r="1" :fill="GRID_DOT" />
				</pattern>
			</defs>
			<g :transform="worldTransform">
				<rect
					v-if="preset"
					:width="page.width"
					:height="page.height"
					:fill="pageFill"
					style="filter: drop-shadow(0 1px 6px rgba(15, 23, 42, 0.18))"
				/>
			</g>
			<rect
				v-bind="gridArea"
				fill="url(#oqiva-grid)"
				pointer-events="none"
				data-testid="grid"
			/>
			<g :transform="worldTransform" data-testid="objects">
				<ShapeView
					v-for="object in visible"
					:key="object.id"
					:object="object"
					:detail="detail"
					:hide-text="object.id === state.editingId"
					:editing-cell="object.id === state.editingId ? state.editingCell : null"
					:fonts="fonts"
					:sketch="sketch"
				/>
				<ShapeView v-if="previewObject" :object="previewObject" :sketch="sketch" />
			</g>
			<MindMapLayer
				:store="store"
				:controller="controller"
				:transform="worldTransform"
				:cull-area="cullArea"
				:detail="detail"
				:background="pageFill"
				:fonts="fonts"
			/>
			<FlowchartLayer
				:store="store"
				:controller="controller"
				:transform="worldTransform"
				:cull-area="cullArea"
				:detail="detail"
				:background="pageFill"
				:fonts="fonts"
			/>
			<g :transform="worldTransform" data-testid="connectors">
				<ConnectorView
					v-for="connector in visibleConnectors"
					:key="connector.id"
					:connector="connector"
					:path="paths.get(connector.id)"
					:detail="detail"
					:background="pageFill"
					:hide-label="connector.id === state.editingId"
					:fonts="fonts"
					:sketch="sketch"
				/>
				<ConnectorView
					v-if="previewConnector"
					:connector="previewConnector.connector"
					:path="previewConnector.path"
					:detail="false"
				/>
			</g>
			<InkLayer :store="store" :transform="worldTransform" />
			<SelectionOverlay :store="store" :paths="controller.paths" />
		</svg>
		<slot />
	</div>
</template>
