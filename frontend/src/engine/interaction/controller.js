// Turns pointer events into changes to the board. It owns no document state: it reads the
// store, and changes it through the store's operations and gestures. It takes plain event
// objects ({clientX, clientY, button, shiftKey, ctrlKey, metaKey, target}), so it can be
// driven in tests without a browser.

import { markRaw } from "vue"
import {
	boundsOfObjects,
	centerOf,
	growRect,
	objectBounds,
	rectFromPoints,
	rectsIntersect,
	rotatePoint,
} from "../geometry/bounds"
import {
	bendFor,
	connectorHit,
	connectorPath,
	CONNECTABLE_KINDS,
	distanceToSegment,
	isAttached,
	nearestAnchor,
	pathIntersectsRect,
	resolveConnectors,
} from "../geometry/connectors"
import { objectsInRect, topObjectAt } from "../geometry/hit"
import { HANDLES, resizeBox, rotationFor, snapAngle } from "../geometry/resize"
import { fitBounds, panBy, toBoard, visibleRect, zoomAt } from "../geometry/viewport"
import { autoHeight } from "../text/fit"
import { connectorToolById } from "../model/connectorTools"
import {
	createConnector,
	createFrame,
	createIcon,
	createNote,
	createObject,
	createTable,
	defaultRect,
	NOTE_SIZE,
} from "../model/factories"
import { presetObject, pushRecentPreset } from "../model/library"
import { newId } from "../model/ids"
import { normalizeRotation, pageSize } from "../model/schema"
import { toolById } from "../model/shapes"
import { createStroke, thinPoints } from "../model/strokes"
import { createPinch } from "./touch"
import { ERASER_RADIUS, newSweep, sweepInk, sweepObjects, sweepOps } from "./eraser"
import { libraryPlacement, OPPOSITE, quickAddRect, quickTarget } from "./placement"
import { createConnectorPaths } from "../render/connectorPaths"
import { expandToGroups } from "../store/arrange"
import { cellAt, scaleTable, setTrackSize, withTable } from "../store/tableOps"
import { createMapLayouts, sized } from "../modes/mindmap/layouts"
import { runMindmapCommand } from "../modes/mindmap/commands"
import { runFlowCommand } from "../modes/flowchart/commands"
import { createFlowLayouts, layoutBounds, nodeBox as flowNodeBox } from "../modes/flowchart/layouts"
import { applyFlowChange } from "../modes/flowchart/storeOps"
import * as flowOps from "../modes/flowchart/ops"
import { applyChange as applyMapChange } from "../modes/mindmap/storeOps"
import * as mapTree from "../modes/mindmap/tree"
import { paintOnto } from "./actions"
import { dropEmptyDraft } from "./looseEnds"
import { movableDiagramIds, movedPatch } from "../store/diagrams"
import { snapToGuides } from "./guides"
import { BAR_ROOM, centerOn, setViewport } from "./view"

const CLICK_SLOP_PX = 3 // a press that moves less than this is a click, not a drag
const HIT_TOLERANCE_PX = 4
const WHEEL_ZOOM_RATE = 0.00095
const SNAP_PX = 14 // how near an anchor must be for a connector end to attach
const ANCHOR_REVEAL_PX = 48 // shapes this near the pointer show their anchors
const QUICK_ZONE_PX = 64 // the hover arrows stay while the pointer is within this of their shape
const GUIDE_SNAP_PX = 6 // how close an edge must be to snap to a guide
const EDGE_ZONE_PX = 40 // dragging this close to the edge of the view scrolls it
const EDGE_SPEED = 700 // board pixels per second at the very edge

export class CanvasController {
	constructor(store, { bounds = () => ({ left: 0, top: 0 }), measure, ask = null }) {
		this.store = store
		this.bounds = bounds
		this.measure = measure
		this.ask = ask // (message) -> Promise<boolean>, for questions such as deleting a whole branch
		this.drag = null
		this.pinch = createPinch() // two fingers on a touch screen pan and zoom
		this.pinchLock = false // after a pinch, the finger left down does nothing until it lifts
		this.paths = createConnectorPaths(store)
		// Where every mind map's nodes are, worked out from the trees and kept up to date.
		this.maps = createMapLayouts(store, sized(measure), () => store.state.fontsTick)
		// The same for flowcharts: node sizes and where every arrow runs.
		this.flows = createFlowLayouts(store, measure, () => store.state.fontsTick)
		// Where the maps and charts are, for fitting the view to the board and for the minimap.
		store.extraBounds = () => [
			...[...this.maps.value.values()].map((layout) => layout.bounds),
			...[...this.flows.value.values()].map((layout) => layoutBounds(layout)).filter(Boolean),
		]
	}

	// The flowchart step under a board point: {layout, node, box}, or null. The topmost (last drawn) wins.
	flowAt(point, slop = 0) {
		let found = null
		for (const layout of this.flows.value.values()) {
			for (const node of layout.nodes) {
				const size = layout.sizes.get(node.id)
				if (!size) continue
				if (
					point.x >= node.x - size.w / 2 - slop &&
					point.x <= node.x + size.w / 2 + slop &&
					point.y >= node.y - size.h / 2 - slop &&
					point.y <= node.y + size.h / 2 + slop
				)
					found = {
						layout,
						node,
						box: {
							x: node.x - size.w / 2,
							y: node.y - size.h / 2,
							w: size.w,
							h: size.h,
						},
					}
			}
		}
		return found
	}

	// The arrow of a flowchart nearest a board point (within ``slop``), or null.
	flowEdgeAt(point, slop) {
		let best = null
		for (const layout of this.flows.value.values()) {
			for (const edge of layout.edges) {
				const route = layout.routes.get(edge.id)
				if (!route) continue
				for (let i = 1; i < route.points.length; i++) {
					const d = distanceToSegment(point, route.points[i - 1], route.points[i])
					if (d <= slop && (!best || d < best.d)) best = { layout, edge, d }
				}
			}
		}
		return best
	}

	// Flowchart commands from a button, the type picker or the pointer. They share the keyboard's code.
	flowHost() {
		return {
			measure: (text, size) => this.measure(text, { size }),
			ask: this.ask,
			// bring a step that landed off screen (or under the tool bars) into view
			reveal: (point) =>
				this.revealRect({ x: point.x - 110, y: point.y - 90, w: 220, h: 230 }),
		}
	}

	flowCommand(command) {
		return runFlowCommand(this.store, command, this.flowHost())
	}

	// The mind map node under a board point: {layout, node, box}, or null.
	nodeAt(point, slop = 0) {
		for (const layout of this.maps.value.values()) {
			const b = layout.bounds
			if (
				point.x < b.x - slop ||
				point.y < b.y - slop ||
				point.x > b.x + b.w + slop ||
				point.y > b.y + b.h + slop
			)
				continue
			for (const node of layout.nodes) {
				const box = layout.boxes.get(node.id)
				if (
					box &&
					point.x >= box.x - slop &&
					point.x <= box.x + box.w + slop &&
					point.y >= box.y - slop &&
					point.y <= box.y + box.h + slop
				)
					return { layout, node, box }
			}
		}
		return null
	}

	// Where a dragged node would land if it were let go at ``point``: onto another node (becomes its
	// child), or just above or below one (becomes its sibling). Never inside its own subtree.
	mapDropTarget(layout, draggedId, point) {
		const nodes = layout.nodes
		const own = new Set(mapTree.subtreeIds(nodes, draggedId))
		for (const node of nodes) {
			if (own.has(node.id)) continue
			const box = layout.boxes.get(node.id)
			if (!box || point.x < box.x - 6 || point.x > box.x + box.w + 6) continue
			if (point.y < box.y - 10 || point.y > box.y + box.h + 10) continue
			const third = box.h / 3
			if (node.parentId && point.y < box.y + third) return { type: "before", id: node.id }
			if (node.parentId && point.y > box.y + box.h - third)
				return { type: "after", id: node.id }
			return { type: "into", id: node.id }
		}
		return null
	}

	// Puts the dragged node where the drop target says, as one step. False if it would change nothing.
	dropNode(layout, draggedId, target) {
		const nodes = layout.nodes
		let parentId = target.id
		let index = null
		if (target.type !== "into") {
			const anchor = nodes.find((n) => n.id === target.id)
			parentId = anchor.parentId
			const siblings = mapTree.childrenOf(nodes, parentId).filter((n) => n.id !== draggedId)
			const at = siblings.findIndex((n) => n.id === target.id)
			index = at + (target.type === "after" ? 1 : 0)
		}
		const change = mapTree.reparent(nodes, draggedId, parentId, index)
		return applyMapChange(this.store, layout.map.id, change, {
			label: "Move node",
			select: draggedId,
			selectUndo: [draggedId],
		})
	}

	// Mind map commands from a button or the pointer (Tab, Enter, collapse...). They share the
	// keyboard's code, so a click on "+" does exactly what Tab does.
	mapHost() {
		return {
			layout: (id) => this.maps.value.get(id),
			ask: this.ask,
			viewCenter: () => {
				const view = visibleRect(this.state.viewport, this.state.size)
				return { x: view.x + view.w / 2, y: view.y + view.h / 2 }
			},
		}
	}

	// ----- freehand: pen, highlighter, eraser, laser -----

	// Points closer than this (in board units, about a pixel and a bit on screen) are thinned out while drawing.
	inkGap() {
		return Math.max(0.4, 1.2 / this.state.viewport.scale)
	}

	// A pen (a stylus on a tablet or a phone) tells how hard it presses; a mouse or a finger does not.
	pressureOf(event) {
		return event?.pointerType === "pen" && event.pressure > 0 ? event.pressure : undefined
	}

	startInk(ink, point, event) {
		const options = this.state.ink[ink]
		const p = this.pressureOf(event)
		const points = markRaw([p === undefined ? [point.x, point.y] : [point.x, point.y, p]])
		this.drag = { type: "ink", ink, points, color: options.color, width: options.width }
		this.state.inkPreview = { points, color: options.color, width: options.width, ink }
	}

	extendInk(drag, point, event) {
		const last = drag.points[drag.points.length - 1]
		if (Math.hypot(point.x - last[0], point.y - last[1]) < this.inkGap()) return
		const p = this.pressureOf(event)
		drag.points.push(p === undefined ? [point.x, point.y] : [point.x, point.y, p])
		this.state.inkPreview = {
			points: drag.points,
			color: drag.color,
			width: drag.width,
			ink: drag.ink,
		}
	}

	// Lifting the pen makes the stroke: one undo step, and the pen stays ready for the next one.
	finishInk(drag, point, event) {
		this.state.inkPreview = null
		const last = drag.points[drag.points.length - 1]
		if (last[0] !== point.x || last[1] !== point.y)
			drag.points.push(
				last.length === 3
					? [point.x, point.y, this.pressureOf(event) ?? last[2]]
					: [point.x, point.y],
			)
		const points = thinPoints(drag.points, this.inkGap())
		const stroke = createStroke({
			points,
			color: drag.color,
			width: drag.width,
			ink: drag.ink,
			z: this.store.nextZ(),
		})
		this.store.addObjects([stroke], {
			label: drag.ink === "pen" ? "Draw" : "Highlight",
			select: false,
		})
	}

	eraserRadius() {
		return ERASER_RADIUS[this.state.ink.eraserSize] || ERASER_RADIUS.m
	}

	startErase(point) {
		const sweep = newSweep()
		this.drag = { type: "erase", sweep, last: [point.x, point.y] }
		this.extendErase(this.drag, point, true)
	}

	extendErase(drag, point, first = false) {
		const radius = this.eraserRadius()
		const from = drag.last
		const to = [point.x, point.y]
		drag.last = to
		this.state.eraser = { x: point.x, y: point.y, r: radius }
		const { sweep } = drag
		const objects = this.store.objects.value
		let changed
		if (this.state.ink.eraserMode === "object") {
			changed = sweepObjects(sweep, objects, from, to, radius)
			// lines under the tip go too
			const steps = Math.max(
				1,
				Math.ceil(Math.hypot(to[0] - from[0], to[1] - from[1]) / Math.max(2, radius / 2)),
			)
			for (const connector of this.store.connectors.value) {
				if (sweep.connectors.has(connector.id)) continue
				const path = this.paths.value.get(connector.id)
				if (!path) continue
				for (let i = 0; i <= steps; i++) {
					const at = {
						x: from[0] + ((to[0] - from[0]) * i) / steps,
						y: from[1] + ((to[1] - from[1]) * i) / steps,
					}
					if (connectorHit(path, at, radius)) {
						sweep.connectors.add(connector.id)
						changed = true
						break
					}
				}
			}
		} else changed = sweepInk(sweep, objects, from, to, radius)
		if (changed || first)
			this.state.erasePending = {
				hide: new Set(sweep.hide),
				pieces: sweep.pieces,
				marks: new Set([...sweep.marks]),
			}
	}

	finishErase(drag) {
		this.state.erasePending = null
		const ops = sweepOps(drag.sweep, this.store.connectors.value)
		if (ops.length) this.store.applyOps(ops, { label: "Erase", select: [], selectUndo: [] })
	}

	// The laser: a dot where the pointer is and a trail that fades. It is only drawn on this screen.
	// ``event`` holds every place a fast mouse passed since the last frame, which keeps curves round.
	moveLaser(point, event = null) {
		const now = performance.now()
		const laser = this.state.laser || { x: point.x, y: point.y, trail: [] }
		const passed = event?.getCoalescedEvents?.() ?? []
		const gap = 1.5 / this.state.viewport.scale
		for (const place of [...passed.map((e) => this.boardPoint(e)), point]) {
			const last = laser.trail[laser.trail.length - 1]
			if (!last || Math.hypot(place.x - last.x, place.y - last.y) >= gap)
				laser.trail.push({ x: place.x, y: place.y, t: now })
		}
		// places that came together are spread over the time since the ones before them
		const fresh = laser.trail.filter((p) => p.t === now)
		const before = laser.trail[laser.trail.length - fresh.length - 1]
		const span = Math.min(16, before ? now - before.t : 0)
		fresh.forEach((p, i) => (p.t = now - span * (1 - (i + 1) / fresh.length)))
		laser.x = point.x
		laser.y = point.y
		if (laser.trail.length > 400) laser.trail.splice(0, laser.trail.length - 400)
		this.state.laser = laser
	}

	// A flowchart step let go: spliced into the arrow under it, or simply left where it was dropped
	// (which marks it as placed by hand, so Tidy up is what brings it back into the layout).
	dropFlowNode(drag, feedback) {
		const chartId = drag.chartId
		const chart = this.store.getChart(chartId)
		const nodes = this.store.nodesOfChart(chartId)
		const edges = this.store.edgesOfChart(chartId)
		const measure = this.flowHost().measure
		const change = feedback.spliceEdge
			? flowOps.spliceNodeOnEdge(chart, nodes, edges, drag.id, feedback.spliceEdge, {
					measure,
				})
			: flowOps.moveNodes(nodes, [drag.id], Math.round(feedback.dx), Math.round(feedback.dy))
		return applyFlowChange(this.store, chartId, change, {
			label: feedback.spliceEdge ? "Insert step" : "Move",
			select: [drag.id],
			selectUndo: [drag.id],
		})
	}

	// The end of an arrow pulled out of a "+" handle: onto another step it connects them, onto empty
	// canvas it asks what to make there, and a plain click asks what to add next.
	finishFlowLink(drag, event) {
		const feedback = this.state.flowDrag
		this.state.flowDrag = null
		const screen = this.screenPoint(event)
		const pointer = this.boardPoint(event)
		if (drag.moved && feedback?.target) {
			this.flowCommand({ name: "fl.connect", from: drag.from, to: feedback.target })
			return
		}
		this.state.flowPicker = {
			from: drag.from,
			side: drag.side,
			point: { x: screen.x, y: screen.y },
			at: drag.moved ? { x: Math.round(pointer.x), y: Math.round(pointer.y) } : null,
		}
	}

	mapCommand(command) {
		return runMindmapCommand(this.store, command, this.mapHost())
	}

	get state() {
		return this.store.state
	}

	get cursor() {
		if (this.state.panning) return "grabbing"
		if (this.state.tool === "hand" || this.state.spaceHeld) return "grab"
		return this.state.tool === "select" ? "default" : "crosshair"
	}

	// --- connectors: finding them, snapping to anchors ---

	topConnectorAt(point, tolerance) {
		const paths = this.paths.value
		const connectors = this.store.connectors.value
		for (let i = connectors.length - 1; i >= 0; i--) {
			const path = paths.get(connectors[i].id)
			if (path && connectorHit(path, point, tolerance)) return connectors[i]
		}
		return null
	}

	snapAt(point, skipId = null) {
		const found = nearestAnchor(
			this.store.objects.value,
			point,
			SNAP_PX / this.state.viewport.scale,
			skipId,
		)
		return found ? { objectId: found.object.id, anchor: found.anchor } : null
	}

	// Shapes near the pointer show their anchors while a line is being drawn.
	revealAnchors(point) {
		const reach = ANCHOR_REVEAL_PX / this.state.viewport.scale
		this.state.anchorShapes = this.store.objects.value
			.filter(
				(object) =>
					CONNECTABLE_KINDS.has(object.kind) &&
					rectsIntersect(objectBounds(object), {
						x: point.x - reach,
						y: point.y - reach,
						w: reach * 2,
						h: reach * 2,
					}),
			)
			.map((object) => object.id)
	}

	clearConnectHints() {
		this.state.snap = null
		this.state.anchorShapes = []
		this.state.connectorPreview = null
	}

	// The pointer left the board.
	leave() {
		this.state.hoverSection = null
		this.state.cursor = null
	}

	// Pointer moving with no button down: which shape is hovered, and which anchors to show.
	hover(event) {
		this.state.cursor = this.boardPoint(event)
		if (this.state.tool === "laser") return this.moveLaser(this.state.cursor, event)
		if (this.state.tool === "eraser") {
			this.state.eraser = { ...this.state.cursor, r: this.eraserRadius() }
			return
		}
		if (event.target?.dataset?.quick) return // moving onto a quick-add arrow keeps its shape
		const point = this.boardPoint(event)
		if (connectorToolById(this.state.tool)) {
			this.revealAnchors(point)
			this.state.snap = this.snapAt(point)
			return
		}
		if (this.state.tool !== "select" || this.state.readonly) return this.clearHover()
		const hit = topObjectAt(
			this.store.objects.value,
			point,
			HIT_TOLERANCE_PX / this.state.viewport.scale,
		)
		// The outline of the section a click would pick: its border and its name do that.
		this.state.hoverSection = hit?.kind === "frame" ? hit.id : null
		if (hit && hit.kind === "shape") {
			this.state.hoverId = hit.id
			return
		}
		// The arrows sit outside the shape, so the pointer crosses a gap to reach one. They stay put
		// through that gap, and go only once the pointer is well away from the shape.
		const current = this.state.hoverId && this.store.getObject(this.state.hoverId)
		if (
			current &&
			rectsIntersect(
				growRect(objectBounds(current), QUICK_ZONE_PX / this.state.viewport.scale),
				{ x: point.x, y: point.y, w: 0.01, h: 0.01 },
			)
		)
			return
		this.state.hoverId = null
	}

	clearHover() {
		this.state.hoverId = null
		this.state.hoverSection = null
		this.state.anchorShapes = []
		this.state.snap = null
	}

	screenPoint(event) {
		const box = this.bounds()
		return { x: event.clientX - box.left, y: event.clientY - box.top }
	}

	boardPoint(event) {
		return toBoard(this.state.viewport, this.screenPoint(event))
	}

	setSpaceHeld(held) {
		this.state.spaceHeld = held
	}

	// --- pointer ---

	// Touch screens: a second finger turns the gesture into a pan and zoom. Returns true when the
	// event belongs to that and the normal handling must be skipped.
	touchDown(event) {
		if (event.pointerType !== "touch") return false
		const count = this.pinch.down(event.pointerId, this.screenPoint(event))
		if (count < 2) return this.pinchLock
		this.cancel() // whatever one finger had started is abandoned
		this.pinchLock = true
		return true
	}

	touchMove(event) {
		if (event.pointerType !== "touch" || !this.pinch.count) return false
		const change = this.pinch.move(event.pointerId, this.screenPoint(event))
		if (change) {
			const view = this.state.viewport
			setViewport(
				this.store,
				zoomAt(panBy(view, change.dx, change.dy), change.center, view.scale * change.ratio),
			)
		}
		return this.pinchLock
	}

	touchUp(event) {
		if (event.pointerType !== "touch") return false
		const was = this.pinchLock
		if (this.pinch.up(event.pointerId) === 0) this.pinchLock = false
		return was
	}

	pointerDown(event) {
		if (this.touchDown(event)) return
		if (this.drag) return
		const screen = this.screenPoint(event)
		if (event.button === 1 || this.state.tool === "hand" || this.state.spaceHeld) {
			this.drag = { type: "pan", last: screen }
			this.state.panning = true
			return
		}
		if (event.button !== 0) return
		this.state.editingId = null // pressing anywhere else ends text editing, which saves it
		if (!event.target?.closest?.("[data-mmnode],[data-mmadd],[data-mmtoggle]"))
			this.state.editingNodeId = null
		// the same for a flowchart step or arrow label being typed: pressing anywhere else keeps the text
		// and closes the field, so the chart is not left looking selected
		this.state.editingFlowId = null
		this.state.editingFlowNew = false
		if (!event.target?.dataset?.quick) this.state.hoverId = null
		const point = this.boardPoint(event)
		if (this.state.tool === "comment") {
			if (this.state.canComment)
				this.drag = { type: "comment", start: point, startScreen: screen }
			return
		}
		if (this.state.tool === "pen" || this.state.tool === "highlighter") {
			if (!this.state.readonly) this.startInk(this.state.tool, point, event)
			return
		}
		if (this.state.tool === "eraser") {
			if (!this.state.readonly) this.startErase(point)
			return
		}
		if (this.state.tool === "laser") return this.moveLaser(point)
		const connectorTool = connectorToolById(this.state.tool)
		if (connectorTool) {
			if (!this.state.readonly) this.startConnector(connectorTool, point, screen)
			return
		}
		if (["table", "note", "frame"].includes(this.state.tool)) {
			if (!this.state.readonly)
				this.drag = {
					type: "draw",
					tool: { id: this.state.tool },
					start: point,
					startScreen: screen,
				}
			return
		}
		const tool = toolById(this.state.tool)
		if (tool) {
			if (!this.state.readonly)
				this.drag = { type: "draw", tool, start: point, startScreen: screen }
			return
		}
		this.pressInSelectMode(event, point, screen)
	}

	pressInSelectMode(event, point, screen) {
		dropEmptyDraft(this.store) // pressing the board instead of writing: the comment is off
		const quick = event.target?.dataset?.quick
		if (quick && !this.state.readonly) return this.quickAdd(quick)
		const toggle = event.target?.closest?.("[data-mmtoggle]")?.dataset.mmtoggle
		if (toggle) {
			this.store.select([toggle])
			if (this.state.readonly) {
				// Someone who may only look folds and opens branches for themself; nothing is saved.
				const node = this.store.getMapNode(toggle)
				const folded = this.state.viewCollapsed[toggle] ?? node.collapsed
				this.state.viewCollapsed = { ...this.state.viewCollapsed, [toggle]: !folded }
				return
			}
			this.mapCommand({ name: "mm.toggle" })
			return
		}
		const add = event.target?.closest?.("[data-mmadd]")?.dataset.mmadd
		if (add && !this.state.readonly) {
			this.store.select([add])
			this.mapCommand({ name: "mm.child" })
			return
		}
		const flowAdd = event.target?.closest?.("[data-flowadd]")
		if (flowAdd && !this.state.readonly) {
			this.store.select([flowAdd.dataset.flowadd])
			this.state.flowPicker = null
			this.drag = {
				type: "flowlink",
				chartId: this.store.getFlowNode(flowAdd.dataset.flowadd)?.chartId,
				from: flowAdd.dataset.flowadd,
				side: flowAdd.dataset.side,
				start: point,
				startScreen: screen,
				moved: false,
			}
			return
		}
		const flowSlop = HIT_TOLERANCE_PX / this.state.viewport.scale
		const hitFlow = this.flowAt(point, flowSlop)
		if (hitFlow && !this.state.painter) return this.pressFlowNode(event, point, screen, hitFlow)
		const flowEdgeId = event.target?.closest?.("[data-flowedge]")?.dataset.flowedge
		const flowEdge = flowEdgeId
			? { edge: this.store.getFlowEdge(flowEdgeId) }
			: this.flowEdgeAt(point, flowSlop * 3)
		if (flowEdge?.edge && !this.state.painter) {
			const id = flowEdge.edge.id
			if (event.shiftKey && this.state.selection.every((x) => this.store.getFlowEdge(x)))
				this.store.select(
					this.state.selection.includes(id)
						? this.state.selection.filter((x) => x !== id)
						: [...this.state.selection, id],
				)
			else this.store.select([id])
			this.state.flowPicker = null
			return
		}
		const hitNode = this.nodeAt(point, HIT_TOLERANCE_PX / this.state.viewport.scale)
		if (hitNode && !this.state.painter) return this.pressNode(event, point, screen, hitNode)
		const handle = event.target?.dataset?.handle
		const selected = this.store.selectedObjects()
		const lines = this.store.selectedConnectors()
		if (handle?.startsWith("line-") && lines.length === 1 && !selected.length) {
			if (!this.state.readonly) this.startLineHandle(handle, lines[0])
			return
		}
		if (/^(row|col)-\d+$/.test(handle || "")) {
			const [object] = selected
			if (object?.kind === "table" && selected.length === 1 && !lines.length)
				if (!this.state.readonly) this.startTrack(handle, object, point)
			return
		}
		if (
			handle &&
			!handle.startsWith("line-") &&
			selected.length === 1 &&
			!lines.length &&
			!this.state.readonly
		) {
			const object = selected[0]
			const gesture = this.store.beginGesture([object.id])
			this.drag =
				handle === "rotate"
					? { type: "rotate", object, gesture }
					: { type: "resize", object, handle, gesture }
			return
		}
		const tolerance = HIT_TOLERANCE_PX / this.state.viewport.scale
		// Lines are drawn above shapes, so a press on a line picks the line.
		const hit =
			this.topConnectorAt(point, tolerance * 2) ||
			topObjectAt(this.store.objects.value, point, tolerance)
		if (hit) {
			if (this.state.painter) {
				if (!this.state.readonly) paintOnto(this.store, [hit.id])
				return
			}
			// Picking one member of a group picks the whole group.
			const members = expandToGroups(this.store.objects.value, [hit.id])
			if (event.shiftKey) {
				const selected = this.state.selection
				const all = members.every((id) => selected.includes(id))
				this.store.select(
					all
						? selected.filter((id) => !members.includes(id))
						: [...new Set([...selected, ...members])],
				)
				return
			}
			if (hit.kind === "table") {
				const cell = cellAt(hit, point)
				if (cell) this.state.tableCell = { id: hit.id, ...cell }
			}
			const alreadySelected = this.state.selection.includes(hit.id)
			if (!alreadySelected) this.store.select(members)
			// A click on one of several selected objects narrows the selection to it.
			const several = alreadySelected && this.state.selection.length > members.length
			this.startMove(point, screen, several ? members : null)
			return
		}
		this.state.painter = null // painting on nothing puts the format down
		// Once a section is picked (a double-click inside it does that), a drag on its empty inside
		// moves it. In one that is not picked, a drag draws a selection box (so does Shift).
		const section = this.sectionAt(point)
		if (section && !event.shiftKey && this.state.selection.includes(section.id)) {
			const members = expandToGroups(this.store.objects.value, [section.id])
			const several = this.state.selection.length > members.length
			this.startMove(point, screen, several ? members : null)
			return
		}
		if (!event.shiftKey) this.store.clearSelection()
		this.drag = {
			type: "marquee",
			start: point,
			base: event.shiftKey ? [...this.state.selection] : [],
		}
	}

	// A right-click acts on what is under the pointer: that is selected first, unless it is already
	// part of the selection. On empty board nothing is.
	pickForMenu(event) {
		this.cancel()
		const point = this.boardPoint(event)
		const slop = HIT_TOLERANCE_PX / this.state.viewport.scale
		const line = this.topConnectorAt(point, slop * 2)
		const object = line || topObjectAt(this.store.objects.value, point, slop)
		const id =
			this.flowAt(point, slop)?.node.id ??
			this.flowEdgeAt(point, slop * 3)?.edge.id ??
			this.nodeAt(point, slop)?.node.id ??
			object?.id ??
			this.sectionAt(point)?.id
		if (!id) this.store.clearSelection()
		else if (!this.state.selection.includes(id))
			this.store.select(
				this.store.getObject(id) ? expandToGroups(this.store.objects.value, [id]) : [id],
			)
	}

	// Everything selected follows the pointer: shapes, lines with free ends, flowchart steps, and a
	// whole mind map when its central idea is among them. ``collapseTo`` is what to select if the
	// press turns out to be a click.
	startMove(point, screen, collapseTo = null) {
		const ids = this.withFrameContents([...this.state.selection])
		this.drag = {
			type: "move",
			start: point,
			startScreen: screen,
			moved: false,
			ids,
			origins: new Map(
				ids.map((id) => [id, this.store.getItem(id) || this.store.getMap(id)]),
			),
			collapseTo,
			gesture: this.state.readonly ? null : this.store.beginGesture(ids),
			...this.snapTargets(ids),
		}
	}

	// True when ``id`` is one of several selected things that can be moved together.
	movesTogether(id) {
		const { selection } = this.state
		if (selection.length < 2 || !selection.includes(id)) return false
		return (
			movableDiagramIds(this.store, selection).length > 0 ||
			selection.some((other) => this.store.getObject(other))
		)
	}

	// The flowchart steps and arrows, or else the mind map nodes, that a rectangle touches.
	diagramItemsIn(rect) {
		const flow = []
		for (const layout of this.flows.value.values()) {
			for (const node of layout.nodes) {
				const size = layout.sizes.get(node.id)
				if (!size) continue
				if (
					rectsIntersect(
						{ x: node.x - size.w / 2, y: node.y - size.h / 2, w: size.w, h: size.h },
						rect,
					)
				)
					flow.push(node.id)
			}
			for (const edge of layout.edges) {
				const route = layout.routes.get(edge.id)
				if (route && pathIntersectsRect({ points: route.points }, rect)) flow.push(edge.id)
			}
		}
		if (flow.length) return flow
		const nodes = []
		for (const layout of this.maps.value.values())
			for (const node of layout.nodes) {
				const box = layout.boxes.get(node.id)
				if (box && rectsIntersect(box, rect)) nodes.push(node.id)
			}
		return nodes
	}

	// A press on a flowchart step: select it (Shift adds or removes), and get ready to drag it.
	pressFlowNode(event, point, screen, { layout, node }) {
		const selected = this.state.selection
		this.state.flowPicker = null
		if (event.shiftKey) {
			const onlySteps = selected.every((id) => this.store.getFlowNode(id))
			this.store.select(
				selected.includes(node.id)
					? selected.filter((id) => id !== node.id)
					: onlySteps
						? [...selected, node.id]
						: [node.id],
			)
			return
		}
		if (this.movesTogether(node.id)) return this.startMove(point, screen, [node.id])
		if (!selected.includes(node.id) || selected.length > 1) this.store.select([node.id])
		if (this.state.readonly) return
		this.drag = {
			type: "flownode",
			chartId: layout.chart.id,
			id: node.id,
			start: point,
			startScreen: screen,
			moved: false,
		}
	}

	// A press on a mind map node: select it (Shift adds or removes), and get ready to drag it.
	pressNode(event, point, screen, { layout, node }) {
		const selected = this.state.selection
		if (event.shiftKey) {
			const onlyNodes = selected.every((id) => this.store.getMapNode(id))
			this.store.select(
				selected.includes(node.id)
					? selected.filter((id) => id !== node.id)
					: onlyNodes
						? [...selected, node.id]
						: [node.id],
			)
			return
		}
		if (this.movesTogether(node.id)) return this.startMove(point, screen, [node.id])
		if (!selected.includes(node.id) || selected.length > 1) this.store.select([node.id])
		if (this.state.readonly) return
		this.drag = {
			type: "node",
			layout,
			id: node.id,
			isRoot: node.id === layout.map.rootId,
			start: point,
			startScreen: screen,
			moved: false,
		}
	}

	// Moving a frame moves what lies wholly inside it.
	withFrameContents(selected) {
		const ids = [...new Set([...selected, ...movableDiagramIds(this.store, selected)])]
		const objects = this.store.objects.value
		const chosen = new Set(ids)
		const frames = objects.filter((o) => chosen.has(o.id) && o.kind === "frame")
		if (!frames.length) return ids
		const inFrame = (box) =>
			frames.some(
				(f) =>
					box.x >= f.x &&
					box.y >= f.y &&
					box.x + box.w <= f.x + f.w &&
					box.y + box.h <= f.y + f.h,
			)
		const extra = objects.filter((o) => inFrame(objectBounds(o))).map((o) => o.id)
		for (const layout of this.flows.value.values())
			for (const node of layout.nodes) {
				const size = layout.sizes.get(node.id)
				if (size && inFrame(flowNodeBox(node, size))) extra.push(node.id)
			}
		for (const layout of this.maps.value.values())
			if (inFrame(layout.bounds)) extra.push(layout.map.id)
		return [...ids, ...extra.filter((id) => !chosen.has(id))]
	}

	pointerMove(event) {
		if (this.touchMove(event)) return
		const drag = this.drag
		if (!drag) return this.hover(event)
		this.lastMove = event
		this.state.dragging = drag.type !== "pan"
		this.state.hoverSection = null
		const screen = this.screenPoint(event)
		const point = this.boardPoint(event)
		this.state.cursor = point
		if (this.state.tool === "laser") this.moveLaser(point, event)
		switch (drag.type) {
			case "ink":
				this.extendInk(drag, point, event)
				break
			case "erase":
				this.extendErase(drag, point)
				break
			case "pan":
				setViewport(
					this.store,
					panBy(this.state.viewport, screen.x - drag.last.x, screen.y - drag.last.y),
				)
				drag.last = screen
				break
			case "move":
				this.moveSelection(drag, point, screen, event.altKey)
				break
			case "resize":
				this.resize(drag, point, event.shiftKey)
				break
			case "table-track":
				this.moveTrack(drag, point)
				break
			case "node": {
				if (
					!drag.moved &&
					Math.hypot(screen.x - drag.startScreen.x, screen.y - drag.startScreen.y) <
						CLICK_SLOP_PX
				)
					break
				drag.moved = true
				if (drag.isRoot) {
					this.state.mapDrag = {
						mapId: drag.layout.map.id,
						dx: point.x - drag.start.x,
						dy: point.y - drag.start.y,
					}
				} else {
					this.state.mapDrag = {
						nodeId: drag.id,
						point,
						target: this.mapDropTarget(drag.layout, drag.id, point),
					}
				}
				break
			}
			case "flownode": {
				if (
					!drag.moved &&
					Math.hypot(screen.x - drag.startScreen.x, screen.y - drag.startScreen.y) <
						CLICK_SLOP_PX
				)
					break
				drag.moved = true
				const layout = this.flows.value.get(drag.chartId)
				const dx = point.x - drag.start.x
				const dy = point.y - drag.start.y
				// A step with no arrows of its own, dragged over an arrow, would split it.
				let spliceEdge = null
				if (layout && !layout.edges.some((e) => e.from === drag.id || e.to === drag.id)) {
					const hit = this.flowEdgeAt(point, 10 / this.state.viewport.scale)
					if (hit && hit.layout.chart.id === drag.chartId) spliceEdge = hit.edge.id
				}
				this.state.flowDrag = { chartId: drag.chartId, nodeId: drag.id, dx, dy, spliceEdge }
				break
			}
			case "flowlink": {
				if (
					!drag.moved &&
					Math.hypot(screen.x - drag.startScreen.x, screen.y - drag.startScreen.y) <
						CLICK_SLOP_PX
				)
					break
				drag.moved = true
				const hit = this.flowAt(point, 6 / this.state.viewport.scale)
				this.state.flowDrag = {
					chartId: drag.chartId,
					from: drag.from,
					point,
					target:
						hit && hit.node.id !== drag.from && hit.layout.chart.id === drag.chartId
							? hit.node.id
							: null,
				}
				break
			}
			case "rotate": {
				const angle = rotationFor(drag.object, point)
				drag.gesture.set([
					{
						id: drag.object.id,
						patch: {
							rotation: normalizeRotation(event.shiftKey ? snapAngle(angle) : angle),
						},
					},
				])
				break
			}
			case "marquee": {
				const rect = rectFromPoints(drag.start, point)
				this.state.marquee = rect
				const inside = objectsInRect(this.store.objects.value, rect).map(
					(object) => object.id,
				)
				const paths = this.paths.value
				const lines = this.store.connectors.value
					.filter((connector) => {
						const path = paths.get(connector.id)
						return path && pathIntersectsRect(path, rect)
					})
					.map((connector) => connector.id)
				const picked = expandToGroups(this.store.objects.value, inside)
				// Diagrams inside it are picked too, so what was drawn around is what moves or goes.
				const diagram = this.diagramItemsIn(rect)
				this.store.select([...new Set([...drag.base, ...picked, ...lines, ...diagram])])
				break
			}
			case "connect":
				this.moveConnector(drag, point)
				break
			case "line-end":
				this.moveLineEnd(drag, point)
				break
			case "line-bend":
				drag.gesture.set([
					{
						id: drag.connector.id,
						patch: { bend: bendFor(drag.connector, drag.resolved, point) },
					},
				])
				break
			case "draw":
				this.state.preview = {
					tool: drag.tool.id,
					rect: this.drawRect(drag, point, event.shiftKey),
				}
				break
		}
	}

	// The boxes a dragged selection lines up with: every other object on screen, and the page.
	snapTargets(ids) {
		const moving = ids.map((id) => this.store.getObject(id)).filter(Boolean)
		if (!moving.length) return { box: null, targets: [] }
		const box = boundsOfObjects(moving)
		const view = visibleRect(this.state.viewport, this.state.size)
		const chosen = new Set(ids)
		const targets = this.store.objects.value
			.filter((object) => !chosen.has(object.id))
			.map(objectBounds)
			.filter((other) => rectsIntersect(other, view))
		const canvas = this.store.canvas.value
		if (canvas.mode === "preset") {
			const { width, height } = pageSize(canvas)
			targets.push({ x: 0, y: 0, w: width, h: height })
		}
		return { box, targets }
	}

	moveSelection(drag, point, screen, alt = false) {
		if (!drag.gesture) return
		if (!drag.moved) {
			if (
				Math.hypot(screen.x - drag.startScreen.x, screen.y - drag.startScreen.y) <
				CLICK_SLOP_PX
			)
				return
			drag.moved = true
		}
		let dx = point.x - drag.start.x
		let dy = point.y - drag.start.y
		this.state.guides = []
		if (drag.box && !alt) {
			// A light snap: only within a few pixels, and it lets go as soon as you move on.
			const where = { ...drag.box, x: drag.box.x + dx, y: drag.box.y + dy }
			const snap = snapToGuides(
				where,
				drag.targets,
				GUIDE_SNAP_PX / this.state.viewport.scale,
			)
			dx += snap.dx
			dy += snap.dy
			this.state.guides = snap.guides
		}
		const changes = []
		for (const id of drag.ids) {
			const origin = drag.origins.get(id)
			if (!origin) continue
			if (this.store.getFlowNode(id) || this.store.getMap(id)) {
				changes.push({ id, patch: movedPatch(origin, dx, dy) })
			} else if (!this.store.getObject(id) && !this.store.getConnector(id)) {
				continue // an arrow follows its steps and a branch its map: neither has a place of its own
			} else if (origin.geometry) {
				// A line moves only the ends that are not attached to a shape.
				const patch = {}
				for (const end of ["from", "to"])
					if (!isAttached(origin[end]))
						patch[end] = { x: origin[end].x + dx, y: origin[end].y + dy }
				if (Object.keys(patch).length) changes.push({ id, patch })
			} else {
				changes.push({ id, patch: { x: origin.x + dx, y: origin.y + dy } })
			}
		}
		drag.gesture.set(changes)
	}

	// --- drawing and editing lines ---

	startConnector(tool, point, screen) {
		const snap = this.snapAt(point)
		this.drag = {
			type: "connect",
			tool,
			from: snap || { x: point.x, y: point.y },
			startScreen: screen,
			end: null,
		}
		this.state.snap = snap
	}

	moveConnector(drag, point) {
		const snap = this.snapAt(point)
		this.state.snap = snap
		this.revealAnchors(point)
		drag.end = snap || { x: point.x, y: point.y }
		this.state.connectorPreview = {
			from: drag.from,
			to: drag.end,
			geometry: drag.tool.geometry,
			arrow: drag.tool.arrow,
		}
	}

	finishConnector(drag, screen) {
		this.clearConnectHints()
		const dragged =
			Math.hypot(screen.x - drag.startScreen.x, screen.y - drag.startScreen.y) >=
			CLICK_SLOP_PX
		const same =
			isAttached(drag.from) &&
			isAttached(drag.end) &&
			drag.from.objectId === drag.end.objectId &&
			drag.from.anchor === drag.end.anchor
		if (!dragged || !drag.end || same) return
		const connector = createConnector({
			from: drag.from,
			to: drag.end,
			geometry: drag.tool.geometry,
			arrow: drag.tool.arrow,
			theme: this.store.theme.value.preset,
			z: this.store.nextConnectorZ(),
		})
		if (this.store.addItems({ connectors: [connector] }, { label: "Add line" }))
			this.state.tool = "select"
	}

	startLineHandle(handle, connector) {
		const gesture = this.store.beginGesture([connector.id])
		if (handle === "line-bend") {
			const byId = new Map(this.store.objects.value.map((object) => [object.id, object]))
			const resolved = resolveConnectors(this.store.connectors.value, byId).get(connector.id)
			this.drag = { type: "line-bend", connector, resolved, gesture }
			return
		}
		this.drag = {
			type: "line-end",
			connector,
			end: handle === "line-from" ? "from" : "to",
			gesture,
		}
	}

	moveLineEnd(drag, point) {
		const snap = this.snapAt(point)
		this.state.snap = snap
		this.revealAnchors(point)
		drag.gesture.set([
			{ id: drag.connector.id, patch: { [drag.end]: snap || { x: point.x, y: point.y } } },
		])
	}

	// The shape the quick-add arrows belong to: the one under the pointer, or (so a touch screen,
	// which cannot hover, gets them too) the one shape that is selected.
	quickSource() {
		const hovered = this.state.hoverId && this.store.getObject(this.state.hoverId)
		if (hovered?.kind === "shape") return hovered
		const [only, ...rest] = this.store.selectedObjects()
		const lines = this.store.selectedConnectors()
		return only && !rest.length && !lines.length && only.kind === "shape" ? only : null
	}

	// The hover arrows: a copy of the shape on one side, joined to it by an arrow.
	quickAdd(side) {
		const source = this.quickSource()
		if (!source) return
		const geometry = connectorToolById(this.state.lastConnectorTool)?.geometry || "straight"
		// A free card close by on that side is joined first; the next click adds a new one.
		const target = quickTarget(
			source,
			side,
			this.store.objects.value,
			this.store.connectors.value,
		)
		if (target) {
			const joined = createConnector({
				from: { objectId: source.id, anchor: side },
				to: { objectId: target.id, anchor: OPPOSITE[side] },
				geometry,
				arrow: true,
				theme: this.store.theme.value.preset,
				z: this.store.nextConnectorZ(),
			})
			if (this.store.addItems({ connectors: [joined] }, { label: "Connect shapes" })) {
				this.store.select([target.id])
				this.state.hoverId = null
			}
			return
		}
		// A frame is a region the new card may sit in, not something in its way.
		const obstacles = this.store.objects.value
			.filter((object) => object.kind !== "frame")
			.map(objectBounds)
		const rect = quickAddRect(source, side, obstacles)
		const copy = {
			...source,
			id: newId(),
			x: rect.x,
			y: rect.y,
			z: this.store.nextZ(),
			text: source.text ? { ...source.text, paragraphs: [{ runs: [] }] } : null,
		}
		const arrow = createConnector({
			from: { objectId: source.id, anchor: side },
			to: { objectId: copy.id, anchor: OPPOSITE[side] },
			geometry,
			arrow: true,
			theme: this.store.theme.value.preset,
			z: this.store.nextConnectorZ(),
		})
		if (
			this.store.addItems(
				{ objects: [copy], connectors: [arrow] },
				{ label: "Add shape and arrow" },
			)
		) {
			this.store.select([copy.id])
			this.state.hoverId = null
		}
	}

	resize(drag, point, keepAspect) {
		const { object, handle } = drag
		if (object.kind === "table") return this.resizeTable(drag, point, keepAspect)
		let box = resizeBox(object, handle, point, { keepAspect })
		if (object.text) {
			// A shape never shrinks below its text, so the drag stops where the text would no longer fit.
			const needed = autoHeight({ ...object, ...box }, this.measure)
			if (needed && needed > box.h && HANDLES[handle].hy !== 0) {
				box = resizeBox(object, handle, point, { keepAspect: false, minHeight: needed })
			} else if (needed && needed > box.h) {
				box = { ...box, h: needed }
			}
		}
		drag.gesture.set([{ id: object.id, patch: box }])
	}

	// A table is resized by stretching its columns and rows together, never below the minimum cell.
	resizeTable(drag, point, keepAspect) {
		const { object, handle } = drag
		const box = resizeBox(object, handle, point, { keepAspect })
		const table = scaleTable(object.table, box.w, box.h)
		const size = withTable(table)
		const patch = { ...size, x: box.x, y: box.y }
		if (!object.rotation) {
			// If a minimum cell stopped it short, the edge being dragged stays with the pointer.
			if (HANDLES[handle].hx < 0) patch.x = box.x + box.w - size.w
			if (HANDLES[handle].hy < 0) patch.y = box.y + box.h - size.h
		}
		drag.gesture.set([{ id: object.id, patch }])
	}

	// A row or column of a table is dragged by its far border, on its own.
	startTrack(handle, object, point) {
		const [axis, index] = handle.split("-")
		const sizes = axis === "row" ? object.table.rowH : object.table.colW
		this.drag = {
			type: "table-track",
			object,
			axis,
			index: Number(index),
			start: this.tableLocal(object, point),
			size: sizes[Number(index)],
			gesture: this.store.beginGesture([object.id]),
		}
	}

	tableLocal(object, point) {
		return object.rotation ? rotatePoint(point, centerOf(object), -object.rotation) : point
	}

	moveTrack(drag, point) {
		const local = this.tableLocal(drag.object, point)
		const moved = drag.axis === "row" ? local.y - drag.start.y : local.x - drag.start.x
		const table = setTrackSize(
			drag.object.table,
			drag.axis,
			drag.index,
			Math.round(drag.size + moved),
			this.measure,
		)
		drag.gesture.set([{ id: drag.object.id, patch: withTable(table) }])
	}

	drawRect(drag, point, shiftKey) {
		if (drag.tool.ratio || shiftKey) {
			const size = Math.max(
				Math.abs(point.x - drag.start.x),
				Math.abs(point.y - drag.start.y),
			)
			return {
				x: point.x >= drag.start.x ? drag.start.x : drag.start.x - size,
				y: point.y >= drag.start.y ? drag.start.y : drag.start.y - size,
				w: size,
				h: size,
			}
		}
		return rectFromPoints(drag.start, point)
	}

	// The browser took the touch away (a call, a swipe from the edge): nothing is half done.
	pointerCancel(event) {
		if (event?.pointerType === "touch") {
			this.pinch.reset()
			this.pinchLock = false
		}
		this.cancel()
	}

	pointerUp(event) {
		if (this.touchUp(event)) return
		const drag = this.drag
		if (!drag) return
		this.drag = null
		this.lastMove = null
		this.state.dragging = false
		this.state.panning = false
		this.state.guides = []
		switch (drag.type) {
			case "ink":
				this.finishInk(drag, this.boardPoint(event), event)
				break
			case "erase":
				this.finishErase(drag)
				break
			case "move":
				if (drag.moved) drag.gesture?.commit("Move")
				else if (drag.collapseTo) this.store.select(drag.collapseTo)
				break
			case "resize":
				drag.gesture.commit("Resize")
				break
			case "rotate":
				drag.gesture.commit("Rotate")
				break
			case "table-track":
				drag.gesture.commit(drag.axis === "row" ? "Resize row" : "Resize column")
				break
			case "node": {
				const feedback = this.state.mapDrag
				this.state.mapDrag = null
				if (!drag.moved) break
				if (drag.isRoot && feedback?.mapId) {
					const origin = drag.layout.map.origin
					this.store.applyOps(
						[
							{
								t: "update",
								list: "maps",
								changes: [
									{
										id: drag.layout.map.id,
										patch: {
											origin: {
												x: Math.round(origin.x + feedback.dx),
												y: Math.round(origin.y + feedback.dy),
											},
										},
									},
								],
							},
						],
						{ label: "Move mind map", select: [drag.id], selectUndo: [drag.id] },
					)
				} else if (feedback?.target) {
					this.dropNode(drag.layout, drag.id, feedback.target)
				}
				break
			}
			case "flownode": {
				const feedback = this.state.flowDrag
				this.state.flowDrag = null
				if (!drag.moved || !feedback) break
				this.dropFlowNode(drag, feedback)
				break
			}
			case "flowlink":
				this.finishFlowLink(drag, event)
				break
			case "marquee":
				this.state.marquee = null
				break
			case "connect":
				this.finishConnector(drag, this.screenPoint(event))
				break
			case "comment":
				if (
					Math.hypot(...this.delta(this.screenPoint(event), drag.startScreen)) <
					CLICK_SLOP_PX
				)
					this.placeComment(drag.start)
				break
			case "line-end":
				this.clearConnectHints()
				drag.gesture.commit("Move line end")
				break
			case "line-bend":
				drag.gesture.commit("Bend line")
				break
			case "draw":
				this.finishDraw(
					drag,
					this.boardPoint(event),
					this.screenPoint(event),
					event.shiftKey,
				)
				break
		}
	}

	finishDraw(drag, point, screen, shiftKey) {
		this.state.preview = null
		const dragged =
			Math.hypot(screen.x - drag.startScreen.x, screen.y - drag.startScreen.y) >=
			CLICK_SLOP_PX
		if (drag.tool.id === "table") return this.createTableAt(drag, point, dragged, shiftKey)
		if (drag.tool.id === "note") return this.createNoteAt(drag, point, dragged, shiftKey)
		if (drag.tool.id === "frame") return this.createFrameAt(drag, point, dragged)
		const rect = dragged
			? this.drawRect(drag, point, shiftKey)
			: defaultRect(drag.tool.id, drag.start)
		this.createAndSelect(drag.tool.id, rect)
	}

	// A table dragged out over a rectangle, or dropped at the click with ordinary cell sizes.
	createTableAt(drag, point, dragged, shiftKey) {
		const { tableRows: rows, tableCols: cols } = this.state.toolOptions
		const table = createTable({
			rows,
			cols,
			theme: this.store.theme.value.preset,
			z: this.store.nextZ(),
			...(dragged ? { rect: this.drawRect(drag, point, shiftKey) } : { center: drag.start }),
		})
		if (!this.store.addItems({ objects: [table] }, { label: "Add table" })) return
		this.state.tool = "select"
		this.state.tableCell = { id: table.id, row: 0, col: 0 }
	}

	// A sticky note: dragged out, or dropped at the click, then ready for typing.
	createNoteAt(drag, point, dragged, shiftKey) {
		const rect = dragged
			? this.drawRect(drag, point, shiftKey)
			: {
					x: drag.start.x - NOTE_SIZE.w / 2,
					y: drag.start.y - NOTE_SIZE.h / 2,
					...NOTE_SIZE,
				}
		const note = createNote(rect, { z: this.store.nextZ() })
		if (!this.store.addObjects([note], { label: "Add sticky note" })) return
		this.state.tool = "select"
		this.state.editingNew = false
		this.state.editingId = note.id
	}

	createFrameAt(drag, point, dragged) {
		const rect = dragged
			? this.drawRect(drag, point, false)
			: { x: drag.start.x - 240, y: drag.start.y - 160, w: 480, h: 320 }
		const count = this.store.objects.value.filter((o) => o.kind === "frame").length
		const frame = createFrame(rect, { name: `Section ${count + 1}`, z: this.store.nextBackZ() })
		if (!this.store.addObjects([frame], { label: "Add section" })) return
		this.state.tool = "select"
	}

	// The section whose inside a board point is in; of one within another, the inner one.
	sectionAt(point) {
		const around = this.store.objects.value.filter(
			(o) =>
				o.kind === "frame" &&
				point.x >= o.x &&
				point.x <= o.x + o.w &&
				point.y >= o.y &&
				point.y <= o.y + o.h,
		)
		return around.sort((a, b) => a.w * a.h - b.w * b.h)[0] || null
	}

	// The topmost frame a board point is inside, for highlighting where a dragged shape would land.
	frameAtPoint(point) {
		const frames = this.store.objects.value.filter((o) => o.kind === "frame")
		for (let i = frames.length - 1; i >= 0; i--) {
			const f = frames[i]
			if (point.x >= f.x && point.x <= f.x + f.w && point.y >= f.y && point.y <= f.y + f.h)
				return f
		}
		return null
	}

	// Where a new shape of ``size`` goes: at ``drop`` (a drag from the library), beside the one
	// selected shape, or in a free spot near the middle of what is on screen.
	spotFor(size, drop = null) {
		const objects = this.store.objects.value
		const [only, ...rest] = this.store.selectedObjects()
		const alone = only && !rest.length && !this.store.selectedConnectors().length
		const view = visibleRect(this.state.viewport, this.state.size)
		return libraryPlacement({
			size,
			drop,
			selected: alone && only.kind !== "frame" ? { box: objectBounds(only) } : null,
			viewCenter: { x: view.x + view.w / 2, y: view.y + view.h / 2 },
			obstacles: objects.filter((o) => o.kind !== "frame").map(objectBounds),
		})
	}

	// Brings a new object into view if it landed off screen, or under the bars at the top and bottom.
	revealRect(rect) {
		const full = visibleRect(this.state.viewport, this.state.size)
		const { scale } = this.state.viewport
		const view = {
			x: full.x,
			w: full.w,
			y: full.y + BAR_ROOM.top / scale,
			h: full.h - (BAR_ROOM.top + BAR_ROOM.bottom) / scale,
		}
		const inside =
			rect.x >= view.x &&
			rect.y >= view.y &&
			rect.x + rect.w <= view.x + view.w &&
			rect.y + rect.h <= view.y + view.h
		if (!inside) centerOn(this.store, { x: rect.x + rect.w / 2, y: rect.y + rect.h / 2 })
	}

	// Shows a new diagram: scrolls to it, or when it is bigger than the screen zooms out to fit it all.
	showRect(rect) {
		const view = visibleRect(this.state.viewport, this.state.size)
		if (rect.w > view.w || rect.h > view.h)
			setViewport(
				this.store,
				fitBounds(rect, this.state.size, { padding: BAR_ROOM, maxScale: 1 }),
			)
		else this.revealRect(rect)
	}

	// A library shape, placed and selected, with its label selected for typing over.
	placePreset(preset, drop = null) {
		if (this.state.readonly) return null
		const rect = this.spotFor({ w: preset.w, h: preset.h }, drop)
		const object = presetObject(
			preset,
			{ x: rect.x, y: rect.y },
			{ theme: this.store.theme.value.preset, z: this.store.nextZ() },
		)
		if (!this.store.addObjects([object], { label: `Add ${preset.label.toLowerCase()}` }))
			return null
		this.state.tool = "select"
		this.state.recentPresets = pushRecentPreset(this.state.recentPresets, preset.key)
		this.state.hintFrame = null
		this.revealRect(rect)
		if (object.text) {
			this.state.editingNew = false
			this.state.editingSelectAll = true
			this.state.editingId = object.id
		}
		return object
	}

	// An icon or an emoji from the picker.
	placeIcon(choice, drop = null) {
		if (this.state.readonly) return null
		const size = 64
		const rect = this.spotFor({ w: size, h: size }, drop)
		const object = createIcon({
			...choice,
			center: { x: rect.x + size / 2, y: rect.y + size / 2 },
			size,
			theme: this.store.theme.value.preset,
			z: this.store.nextZ(),
		})
		if (!this.store.addObjects([object], { label: "Add icon" })) return null
		this.state.tool = "select"
		this.revealRect(rect)
		return object
	}

	delta(a, b) {
		return [a.x - b.x, a.y - b.y]
	}

	// A click with the comment tool: a shape under it gets the comment, otherwise the place does.
	placeComment(point) {
		const hit = topObjectAt(
			this.store.objects.value,
			point,
			HIT_TOLERANCE_PX / this.state.viewport.scale,
		)
		// Words already typed for a comment placed elsewhere come along to the new place.
		this.state.commentDraft = hit
			? { anchor_type: "shape", shape_id: hit.id }
			: { anchor_type: "point", x: Math.round(point.x), y: Math.round(point.y) }
		this.state.commentsOpen = true
		this.state.openThread = null
		this.state.tool = "select"
	}

	// Places a new object, selects it, and goes back to the select tool.
	createAndSelect(toolId, rect, { edit = toolId === "text" } = {}) {
		const object = createObject(toolId, rect, {
			theme: this.store.theme.value.preset,
			z: this.store.nextZ(),
			sides: this.state.toolOptions.sides,
		})
		if (
			!this.store.addObjects([object], {
				label: toolId === "text" ? "Add text box" : "Add shape",
			})
		)
			return null
		if (toolId !== "text") this.state.lastShapeTool = toolId
		this.state.tool = "select"
		if (edit) {
			this.state.editingNew = object.kind === "text"
			this.state.editingId = object.id
		}
		return object
	}

	// Pressing Escape, or switching tools, abandons whatever is half done.
	cancel() {
		const drag = this.drag
		this.drag = null
		this.state.panning = false
		this.state.preview = null
		this.state.marquee = null
		this.state.guides = []
		this.state.dragging = false
		this.state.mapDrag = null
		this.state.flowDrag = null
		this.state.inkPreview = null
		this.state.erasePending = null
		this.state.eraser = null
		this.state.laser = null
		this.lastMove = null
		this.clearConnectHints()
		if (drag?.gesture) drag.gesture.cancel()
	}

	doubleClick(event) {
		if (this.state.tool !== "select" || this.state.readonly) return
		const point = this.boardPoint(event)
		const tolerance = HIT_TOLERANCE_PX / this.state.viewport.scale
		const line = this.topConnectorAt(point, tolerance * 2)
		if (line) {
			this.store.select([line.id])
			this.state.editingNew = false
			this.state.editingId = line.id
			return
		}
		// A double-click on a flowchart step or arrow edits its text, and never makes a shape under it.
		const flowStep = this.flowAt(point, tolerance)
		const flowLine = flowStep ? null : this.flowEdgeAt(point, tolerance * 3)
		if (flowStep || flowLine) {
			const id = flowStep ? flowStep.node.id : flowLine.edge.id
			this.store.select([id])
			this.state.editingFlowNew = false
			this.state.editingFlowId = id
			return
		}
		// A double-click on a mind map node edits its text, and never makes a shape under it.
		const node = this.nodeAt(point, tolerance)
		if (node) {
			this.store.select([node.node.id])
			this.state.editingNodeNew = false
			this.state.editingNodeId = node.node.id
			return
		}
		const hit = topObjectAt(this.store.objects.value, point, tolerance)
		if (hit?.kind === "table") {
			const cell = cellAt(hit, point) || { row: 0, col: 0 }
			this.store.select([hit.id])
			this.state.tableCell = { id: hit.id, ...cell }
			this.state.editingNew = false
			this.state.editingCell = cell
			this.state.editingId = hit.id
			return
		}
		if (hit) {
			this.store.select([hit.id])
			this.state.editingNew = false
			this.state.editingCell = null
			// On a frame (its name or border) this edits the name; it never makes a card.
			this.state.editingId = hit.id
			return
		}
		// The empty inside of a section: this is what picks it. With Shift it is added, or taken away.
		const section = this.sectionAt(point)
		if (section) {
			const members = expandToGroups(this.store.objects.value, [section.id])
			const base = event.shiftKey ? this.state.selection : []
			const had = members.every((id) => base.includes(id))
			this.store.select(
				had
					? base.filter((id) => !members.includes(id))
					: [...new Set([...base, ...members])],
			)
			return
		}
		// Double-clicking empty canvas does nothing: every shape is added on purpose, from the bar.
	}

	// Called every animation frame: while something is being dragged near the edge of the view,
	// the view scrolls, and the drag carries on from where the pointer now is on the board.
	autoPanTick(elapsedMs) {
		const drag = this.drag
		if (!drag || drag.type === "pan" || !this.lastMove || elapsedMs <= 0) return false
		const screen = this.screenPoint(this.lastMove)
		const { width, height } = this.state.size
		const speed = (distance) =>
			distance >= EDGE_ZONE_PX ? 0 : (1 - Math.max(distance, 0) / EDGE_ZONE_PX) * EDGE_SPEED
		const step = elapsedMs / 1000
		const vx = speed(width - screen.x) - speed(screen.x)
		const vy = speed(height - screen.y) - speed(screen.y)
		if (!vx && !vy) return false
		const { x, y } = this.state.viewport
		setViewport(this.store, panBy(this.state.viewport, -vx * step, -vy * step))
		if (this.state.viewport.x === x && this.state.viewport.y === y) return false // at the limit of a preset page
		this.pointerMove(this.lastMove) // the same screen point is now somewhere else on the board
		return true
	}

	wheel(event) {
		const viewport = this.state.viewport
		if (event.ctrlKey || event.metaKey) {
			// Ctrl/Cmd and wheel (and a trackpad pinch) zoom around the cursor.
			setViewport(
				this.store,
				zoomAt(
					viewport,
					this.screenPoint(event),
					viewport.scale * Math.exp(-event.deltaY * WHEEL_ZOOM_RATE),
				),
			)
			return
		}
		const horizontal = event.shiftKey && !event.deltaX
		setViewport(
			this.store,
			panBy(
				viewport,
				horizontal ? -event.deltaY : -event.deltaX,
				horizontal ? 0 : -event.deltaY,
			),
		)
	}
}
