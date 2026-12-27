import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { nextTick } from "vue"
import { createObject } from "../model/factories"
import { createDocument } from "../model/schema"
import { createStore } from "../store/createStore"
import { CanvasController } from "./controller"
import { runCommand } from "./commands"
import { watchLooseEnds } from "./looseEnds"

const measure = (text, style) => text.length * style.size * 0.5
const press = (x, y, over = {}) => ({ clientX: x, clientY: y, button: 0, ...over })
const box = (id, x, y) => ({
	...createObject("rectangle", { x, y, w: 100, h: 60 }, { theme: "ocean", z: 1 }),
	id,
})
let store, controller, stop, state
beforeEach(() => {
	store = createStore({ ...createDocument(), objects: [box("s", 100, 100)] })
	state = store.state
	state.size = { width: 1000, height: 700 }
	state.canComment = true
	controller = new CanvasController(store, { measure })
	stop = watchLooseEnds(store, controller)
})
afterEach(() => stop())

async function draftOn(x, y) {
	state.tool = "comment"
	await nextTick()
	controller.pointerDown(press(x, y))
	controller.pointerUp(press(x, y))
	await nextTick()
	expect(state.commentDraft).not.toBeNull()
	expect(state.commentsOpen).toBe(true)
}

describe("a comment that was started and never written", () => {
	it("goes when the panel is closed", async () => {
		await draftOn(500, 400)
		state.commentsOpen = false
		await nextTick()
		expect(state.commentDraft).toBeNull()
	})
	it("goes when the board is pressed", async () => {
		await draftOn(500, 400)
		controller.pointerDown(press(700, 500))
		expect(state.commentDraft).toBeNull()
	})
	it("goes on Escape, before the selection does", async () => {
		await draftOn(150, 130)
		store.select(["s"])
		runCommand(store, controller, { name: "escape" })
		expect(state.commentDraft).toBeNull()
		expect(state.selection).toEqual(["s"])
	})
	it("goes when another tool is picked", async () => {
		await draftOn(500, 400)
		runCommand(store, controller, { name: "tool", tool: "note" })
		await nextTick()
		expect(state.commentDraft).toBeNull()
	})
	it("goes with its shape", async () => {
		await draftOn(150, 130)
		store.removeItems(["s"])
		await nextTick()
		expect(state.commentDraft).toBeNull()
	})
	it("goes when commenting is no longer allowed, words or not", async () => {
		await draftOn(500, 400)
		state.commentText = "half"
		state.canComment = false
		await nextTick()
		expect(state.commentDraft).toBeNull()
		expect(state.commentText).toBe("")
	})
	it("only spaces count as nothing", async () => {
		await draftOn(500, 400)
		state.commentText = "  \n"
		state.commentsOpen = false
		await nextTick()
		expect(state.commentDraft).toBeNull()
	})
})

describe("a comment with words in it is never lost", () => {
	it("stays when the panel closes, the board is pressed or Escape is hit", async () => {
		await draftOn(500, 400)
		state.commentText = "half a thought"
		state.commentsOpen = false
		await nextTick()
		controller.pointerDown(press(700, 500))
		controller.pointerUp(press(700, 500))
		runCommand(store, controller, { name: "escape" })
		expect(state.commentDraft).toMatchObject({ x: 500, y: 400 })
		expect(state.commentText).toBe("half a thought")
	})
	it("stays at the place of its shape when that is deleted", async () => {
		await draftOn(150, 130)
		state.commentText = "about this"
		store.removeItems(["s"])
		await nextTick()
		expect(state.commentDraft).toEqual({ anchor_type: "point", x: 200, y: 100 })
	})
})

describe("other things left half done", () => {
	it("the lit marker goes out with the panel", async () => {
		state.commentsOpen = true
		state.openThread = "t"
		await nextTick()
		state.commentsOpen = false
		await nextTick()
		expect(state.openThread).toBeNull()
	})
	it("a copied format is put down on empty board and on a tool change", async () => {
		state.painter = { style: {} }
		controller.pointerDown(press(800, 600))
		expect(state.painter).toBeNull()
		controller.pointerUp(press(800, 600))
		state.painter = { style: {} }
		state.tool = "pen"
		await nextTick()
		expect(state.painter).toBeNull()
	})
	it("picking a tool ends typing", async () => {
		state.editingId = "s"
		state.tool = "pen"
		await nextTick()
		expect(state.editingId).toBeNull()
	})
	it("a new mind map puts the picked tool down", async () => {
		state.tool = "note"
		runCommand(store, controller, { name: "mm.new" }, { mindmap: controller.mapHost() })
		expect(state.tool).toBe("select")
	})
})

describe("the next-step menu of a flowchart", () => {
	beforeEach(async () => {
		await controller.flowCommand({ name: "fl.new", origin: { x: 400, y: 300 } })
		state.editingFlowId = null
		const step = store.flowNodes.value[0]
		store.select([step.id])
		await nextTick()
		state.flowPicker = { from: step.id, side: "s", point: { x: 1, y: 1 }, at: null }
		await nextTick()
		expect(state.flowPicker).not.toBeNull()
	})
	it("goes when the view moves", async () => {
		state.viewport = { ...state.viewport, x: 40 }
		await nextTick()
		expect(state.flowPicker).toBeNull()
	})
	it("goes with its step, and with the selection", async () => {
		store.clearSelection()
		await nextTick()
		expect(state.flowPicker).toBeNull()
	})
	it("goes when the board becomes read-only", async () => {
		store.setReadonly(true)
		await nextTick()
		expect(state.flowPicker).toBeNull()
	})
})

describe("when the right to edit is taken away", () => {
	it("a tool that no longer works is put down, with what it was doing", async () => {
		state.tool = "rectangle"
		await nextTick()
		controller.pointerDown(press(400, 400))
		controller.pointerMove(press(500, 500))
		store.setReadonly(true)
		await nextTick()
		expect(state.tool).toBe("select")
		expect(state.preview).toBeNull()
		expect(controller.drag).toBeNull()
	})
	it("a shape being dragged goes back", async () => {
		controller.pointerDown(press(150, 130))
		controller.pointerMove(press(350, 330))
		store.setReadonly(true)
		await nextTick()
		expect(store.getObject("s")).toMatchObject({ x: 100, y: 100 })
	})
	it("the hand, the laser and commenting stay", async () => {
		for (const tool of ["hand", "laser", "comment"]) {
			state.tool = tool
			store.setReadonly(true)
			await nextTick()
			expect(state.tool).toBe(tool)
			store.setReadonly(false)
			await nextTick()
		}
	})
})

it("someone who may only look can fold a branch for themself, and nothing is changed", async () => {
	await controller.mapCommand({ name: "mm.new", origin: { x: 0, y: 0 } })
	const [root] = store.mapNodes.value
	await controller.mapCommand({ name: "mm.child" })
	state.editingNodeId = null
	const before = JSON.stringify(store.snapshot())
	store.setReadonly(true)
	const target = {
		dataset: {},
		closest: (q) => (q === "[data-mmtoggle]" ? { dataset: { mmtoggle: root.id } } : null),
	}
	controller.pointerDown({ ...press(0, 0), target })
	const [layout] = controller.maps.value.values()
	expect(layout.boxes.size).toBe(1)
	controller.pointerDown({ ...press(0, 0), target })
	expect([...controller.maps.value.values()][0].boxes.size).toBe(2)
	expect(JSON.stringify(store.snapshot())).toBe(before)
})
