import { beforeEach, describe, expect, it } from "vitest"
import { createObject } from "../model/factories"
import { createDocument } from "../model/schema"
import { createStore } from "../store/createStore"
import { clearClipboard, isOwnCopy, pasteClipboard } from "./clipboard"
import { CanvasController } from "./controller"
import { commandFor } from "./keymap"
import { runCommand } from "./commands"
import { pastedText } from "./pasteText"

const measure = (text, style) => text.length * style.size * 0.5
const press = (x, y, over = {}) => ({ clientX: x, clientY: y, button: 0, ...over })
const board = () => {
	const store = createStore({
		...createDocument(),
		objects: [
			{
				...createObject(
					"rectangle",
					{ x: 1000, y: 100, w: 100, h: 60 },
					{ theme: "ocean", z: 1 },
				),
				id: "s",
			},
		],
	})
	store.state.size = { width: 1600, height: 1000 }
	return store
}
let store, controller
beforeEach(async () => {
	clearClipboard()
	store = board()
	controller = new CanvasController(store, { measure, ask: async () => true })
	await controller.flowCommand({ name: "fl.new", origin: { x: 300, y: 300 } })
	await controller.flowCommand({ name: "fl.add", type: "process" })
	await controller.mapCommand({ name: "mm.new", origin: { x: 700, y: 800 } })
	await controller.mapCommand({ name: "mm.child" })
	store.state.editingFlowId = store.state.editingNodeId = null
})
const run = (name, over) =>
	runCommand(store, controller, { name, ...over }, { flowchart: controller.flowHost() })
const steps = () => store.flowNodes.value
const all = () => run("selectAll")
const valid = () => {
	for (const n of steps()) expect(Number.isFinite(n.x) && Number.isFinite(n.y)).toBe(true)
	const ids = [...store.objects.value, ...steps(), ...store.mapNodes.value].map((x) => x.id)
	expect(new Set(ids).size).toBe(ids.length)
	for (const e of store.flowEdges.value) {
		expect(store.getFlowNode(e.from).chartId).toBe(e.chartId)
		expect(store.getFlowNode(e.to).chartId).toBe(e.chartId)
	}
	for (const m of store.maps.value) expect(store.getMapNode(m.rootId)?.mapId).toBe(m.id)
	for (const n of store.mapNodes.value) {
		expect(n.x).toBeUndefined()
		if (n.parentId) expect(store.getMapNode(n.parentId).mapId).toBe(n.mapId)
	}
}

describe("duplicate", () => {
	it("a whole flowchart becomes a chart of its own, in one undo step", () => {
		store.select(steps().map((n) => n.id))
		run("duplicate")
		expect(store.charts.value).toHaveLength(2)
		expect(steps()).toHaveLength(6)
		expect(store.flowEdges.value).toHaveLength(4)
		expect(store.state.selection).toHaveLength(3)
		valid()
		store.undo()
		expect(store.charts.value).toHaveLength(1)
	})
	it("one step is copied into the same chart", () => {
		store.select([steps()[1].id])
		run("duplicate")
		expect(store.charts.value).toHaveLength(1)
		expect(steps()).toHaveLength(4)
		expect(store.flowEdges.value).toHaveLength(2)
		valid()
	})
	it("a branch is copied beside itself, a central idea with its whole map", () => {
		const child = store.mapNodes.value.find((n) => n.parentId)
		store.select([child.id])
		run("duplicate")
		expect(store.maps.value).toHaveLength(1)
		expect(store.mapNodes.value.filter((n) => n.parentId === child.parentId)).toHaveLength(2)
		valid()
		store.select([store.maps.value[0].rootId])
		run("duplicate")
		expect(store.maps.value).toHaveLength(2)
		expect(store.mapNodes.value).toHaveLength(6)
		valid()
	})
})

describe("copy, cut and paste of everything", () => {
	it("goes to another board complete, and pastes again", () => {
		all()
		run("copy")
		const other = createStore(createDocument())
		pasteClipboard(other)
		pasteClipboard(other)
		expect(other.objects.value).toHaveLength(2)
		expect(other.charts.value).toHaveLength(2)
		expect(other.flowNodes.value).toHaveLength(6)
		expect(other.maps.value).toHaveLength(2)
		expect(other.mapNodes.value).toHaveLength(4)
	})
	it("cut takes the diagrams off without a question, and one undo brings them back", async () => {
		controller.ask = async () => {
			throw new Error("asked")
		}
		all()
		await run("cut")
		expect([store.objects, store.flowNodes, store.mapNodes].map((l) => l.value.length)).toEqual(
			[0, 0, 0],
		)
		pasteClipboard(store)
		expect([store.objects, store.flowNodes, store.mapNodes].map((l) => l.value.length)).toEqual(
			[1, 3, 2],
		)
		valid()
		store.undo()
		store.undo()
		expect(steps()).toHaveLength(3)
		valid()
	})
	it("a read-only board cannot be cut", async () => {
		all()
		store.setReadonly(true)
		await run("cut")
		expect(steps()).toHaveLength(3)
	})
	it("without a working clipboard our own copy is what is pasted", () => {
		expect(isOwnCopy("words")).toBe(false)
		all()
		run("copy")
		expect(isOwnCopy("words")).toBe(true)
	})
})

describe("moving everything together", () => {
	const places = () => [
		store.getObject("s").x,
		...steps().map((n) => n.x),
		store.maps.value[0].origin.x,
	]
	const drag = (x, y) => {
		controller.pointerDown(press(x, y))
		controller.pointerMove(press(x + 50, y + 20, { altKey: true }))
		controller.pointerUp(press(x + 50, y + 20))
	}
	it("dragging a shape, a step or a node of the selection moves all of it, in one undo step", () => {
		const first = steps()[0]
		const grabs = [
			[1050, 130],
			[first.x, first.y],
			[700, 800],
		]
		const before = places()
		for (const [x, y] of grabs) {
			all()
			drag(x, y)
			expect(places()).toEqual(before.map((v) => v + 50))
			valid()
			store.undo()
			expect(places()).toEqual(before)
		}
	})
	it("a click still narrows the selection to one", () => {
		all()
		const n = steps()[0]
		controller.pointerDown(press(n.x, n.y))
		controller.pointerUp(press(n.x, n.y))
		expect(store.state.selection).toEqual([n.id])
	})
	it("the arrow keys nudge several steps, ten at a time with Shift", () => {
		store.select(steps().map((n) => n.id))
		const before = steps().map((n) => n.x)
		run("fl.nav", commandFor({ key: "ArrowRight", shiftKey: true }, { flowchart: true }))
		expect(steps().map((n) => n.x)).toEqual(before.map((x) => x + 10))
	})
	it("the arrow keys nudge a mixed selection", () => {
		all()
		const before = places()
		run("nudge", { dx: 1, dy: 0 })
		expect(places()).toEqual(before.map((v) => v + 1))
		valid()
	})
})

describe("Enter", () => {
	it("types in the one selected shape, and only there", () => {
		expect(commandFor({ key: "Enter" })).toEqual({ name: "editText" })
		expect(commandFor({ key: "Enter" }, { readonly: true })).toBeNull()
		run("editText")
		expect(store.state.editingId).toBeNull()
		store.select(["s"])
		run("editText")
		expect(store.state.editingId).toBe("s")
	})
	it("presses a button reached with the keyboard", () => {
		const target = { tagName: "BUTTON", matches: () => true }
		for (const key of ["Enter", "Tab"])
			expect(commandFor({ key, target }, { mindmap: true })).toBeNull()
		expect(commandFor({ key: "Delete", target })).toEqual({ name: "delete" })
	})
})

describe("the right-click menu's choice", () => {
	it("picks what is under the pointer, keeps a selection it is part of, and clears on nothing", () => {
		controller.pickForMenu(press(1050, 130))
		expect(store.state.selection).toEqual(["s"])
		all()
		const many = store.state.selection.length
		controller.pickForMenu(press(1050, 130))
		expect(store.state.selection).toHaveLength(many)
		controller.pickForMenu(press(1500, 950))
		expect(store.state.selection).toEqual([])
	})
})

describe("pasted words", () => {
	const make = (text) =>
		pastedText(text, { theme: "ocean", z: 1, center: { x: 0, y: 0 }, measure })
	it("become a text box that fits them", () => {
		const one = make("Hello there")
		expect(one.kind).toBe("text")
		expect(one.x).toBeCloseTo(-one.w / 2, 0)
		const two = make("a\r\nb\r\n\r\nc")
		expect(two.text.paragraphs).toHaveLength(4)
		expect(two.h).toBeGreaterThan(one.h)
		expect(make("x".repeat(9000)).w).toBe(480)
	})
	it("nothing is made of nothing", () => {
		for (const text of ["", "  \n ", null, undefined]) expect(make(text)).toBeNull()
	})
})
