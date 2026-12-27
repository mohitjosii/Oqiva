// Things started and then left: a comment not written, a menu left open, a format picked up, a tool
// armed. None may leave a mark on the board that does nothing. Also the ways of working with whole
// diagrams (move, duplicate, cut and paste) and the right-click menu.
import assert from "node:assert/strict"
import { BASE, credentials, finish, launch, shot, signedIn, step } from "./lib.mjs"

const creds = credentials()
const browser = await launch()
const A = await signedIn(browser, creds.a)
const { page } = A
const canvas = page.locator('[data-testid="board-canvas"]').first()
const shapes = page.locator('[data-testid="objects"] > g')
const nodes = page.locator("[data-mmnode]")
const steps = page.locator("[data-flownode]")
const marker = page.getByTestId("comment-draft-pin")
const panel = page.getByTestId("comment-panel")
const box = page.getByLabel("New comment", { exact: true })
const menu = page.getByTestId("board-menu")
const poll = async (check, what, ms = 8000) => {
	const end = Date.now() + ms
	while (Date.now() < end) {
		if (await check()) return
		await new Promise((r) => setTimeout(r, 80))
	}
	throw new Error(`Timed out waiting for ${what}`)
}
const count = (locator, n, what) => poll(async () => (await locator.count()) === n, `${n} ${what}`)
let home
async function newBoard() {
	await page.goto(home)
	await page.getByRole("button", { name: "New board" }).first().click()
	await page.waitForURL(/\/oqiva\/board\//)
	await canvas.waitFor()
	await page.waitForTimeout(400)
}
async function rectangle(x, y) {
	const before = await shapes.count()
	await page.keyboard.press("r")
	await page.mouse.move(x, y)
	await page.mouse.down()
	await page.mouse.move(x + 120, y + 80, { steps: 4 })
	await page.mouse.up()
	await count(shapes, before + 1, "shapes")
	await page.keyboard.press("Escape")
}
async function comment(x, y) {
	await page.getByTestId("comment-tool").click()
	await page.getByTestId("tool-hint").waitFor()
	await page.mouse.click(x, y)
	await marker.waitFor()
	assert.equal(await page.getByTestId("tool-hint").count(), 0, "the hint goes with the tool")
}
const centre = async (locator) => {
	const b = await locator.boundingBox()
	return [b.x + b.width / 2, b.y + b.height / 2]
}

await step("setup: a board with a shape", async () => {
	await page.goto(`${BASE}/oqiva/welcome`)
	await page.getByRole("button", { name: "Continue" }).click()
	await page.waitForURL(/\/oqiva\/w\//)
	home = page.url()
	await newBoard()
	await rectangle(300, 250)
})

await step("a comment that was never written leaves no marker, however it is left", async () => {
	const ways = {
		"the panel's close button": () => panel.getByTitle("Close comments").click(),
		"the comments button": () => page.getByTestId("comments-toggle").click(),
		"the history button": () => page.getByTestId("history-button").click(),
		"a press on the board": () => page.mouse.click(500, 600),
		Escape: () => page.keyboard.press("Escape"),
		"another tool": () => page.getByTestId("comment-tool").click(),
		"deleting the shape": async () => {
			await box.evaluate((el) => el.blur())
			await page.mouse.move(360, 290)
			await page.evaluate(() => {})
			await page.keyboard.press("Control+a")
			await page.keyboard.press("Delete")
		},
	}
	for (const [name, leave] of Object.entries(ways)) {
		await comment(360, 290)
		await poll(() => box.evaluate((el) => el === document.activeElement), `${name}: the box to have the keyboard`)
		if (name === "a press on the board") await shot(page, "draft")
		await leave()
		await count(marker, 0, `markers after ${name}`)
		await page.keyboard.press("Escape")
		if (name === "the history button") await page.getByTestId("history-button").click()
	}
	assert.equal(await shapes.count(), 0)
	await page.keyboard.press("Control+z")
	await count(shapes, 1, "shape")
})

await step("words already typed are kept, and the marker goes back to them", async () => {
	await comment(700, 300)
	await box.fill("Half a thought")
	await panel.getByTitle("Close comments").click()
	await panel.waitFor({ state: "detached" })
	assert.equal(await marker.count(), 1)
	await marker.click()
	assert.equal(await box.inputValue(), "Half a thought")
	await panel.getByRole("button", { name: "Cancel" }).click()
	await count(marker, 0, "markers")
	await comment(700, 300)
	assert.equal(await box.inputValue(), "", "a cancelled comment does not come back")
})

await step("pressing Comment twice sends one comment", async () => {
	await box.fill("Only once")
	await page.keyboard.press("Control+Enter")
	await page.keyboard.press("Control+Enter")
	await page.getByTestId("comment-text").first().waitFor()
	await page.waitForTimeout(700)
	assert.equal(await page.getByTestId("comment-text").count(), 1)
	assert.equal(await marker.count(), 0)
})

await step("people are mentioned with the keyboard; Escape closes the list, not the comment", async () => {
	await comment(800, 450)
	await box.pressSequentially("Hi @")
	const list = page.getByTestId("mention-list")
	await list.waitFor()
	await page.keyboard.press("Escape")
	await list.waitFor({ state: "detached" })
	assert.equal(await marker.count(), 1)
	await box.press("Backspace")
	await box.pressSequentially("@")
	await list.waitFor()
	await page.keyboard.press("Enter")
	assert.match(await box.inputValue(), /^Hi @\S+@\S+ $/)
	await panel.getByRole("button", { name: "Cancel" }).click()
})

await step("a reply half written under one comment does not turn up under another", async () => {
	await comment(600, 550)
	await box.fill("Second")
	await page.keyboard.press("Control+Enter")
	await count(page.getByTestId("comment-thread"), 2, "threads")
	const threads = page.getByTestId("comment-thread")
	await threads.nth(0).getByTestId("comment-reply").click()
	await page.getByRole("textbox", { name: "Reply" }).fill("not sent")
	await threads.nth(1).getByTestId("comment-reply").click()
	assert.equal(await page.getByRole("textbox", { name: "Reply" }).inputValue(), "")
	await threads.nth(1).getByRole("button", { name: "Cancel" }).click()
})

await step("deleting a comment asks first, and no means no", async () => {
	await page.getByTestId("comment-delete").first().click()
	const ask = page.getByRole("dialog").filter({ hasText: "Delete this comment?" })
	await ask.waitFor()
	await page.keyboard.press("Escape")
	await ask.waitFor({ state: "detached" })
	assert.equal(await page.getByTestId("comment-thread").count(), 2)
	await page.getByTestId("comment-delete").first().click()
	await page.getByRole("button", { name: "Confirm" }).click()
	await count(page.getByTestId("comment-thread"), 1, "thread")
	await panel.getByTitle("Close comments").click()
})

await step("the flowchart's next-step menu closes when the person moves on", async () => {
	await newBoard()
	await page.keyboard.press("Shift+F")
	await count(steps, 2, "steps")
	await page.waitForTimeout(200)
	await page.keyboard.press("Escape")
	const picker = page.getByTestId("flow-picker")
	const open = async () => {
		await page.mouse.click(...(await centre(steps.last())))
		await page.mouse.click(...(await centre(page.locator("[data-flowadd]").first())))
		await picker.waitFor()
	}
	await open()
	await page.mouse.wheel(0, 40)
	await picker.waitFor({ state: "detached" })
	await open()
	await page.getByRole("button", { name: "Zoom out" }).click()
	await picker.waitFor({ state: "detached" })
	await open()
	await page.keyboard.press("Escape")
	await picker.waitFor({ state: "detached" })
})

await step("a whole flowchart moves, is duplicated, and is cut and pasted", async () => {
	await page.keyboard.press("Control+a")
	const [x, y] = await centre(steps.first())
	const gap = async () => (await steps.last().boundingBox()).y - (await steps.first().boundingBox()).y
	const was = await gap()
	await page.mouse.move(x, y)
	await page.mouse.down()
	await page.mouse.move(x - 150, y, { steps: 6 })
	await page.mouse.up()
	const [nx] = await centre(steps.first())
	assert.ok(Math.abs(nx - (x - 150)) < 4, `moved to ${nx}, expected ${x - 150}`)
	assert.ok(Math.abs((await gap()) - was) < 2, "the steps kept their places")
	await page.keyboard.press("Control+a")
	await page.keyboard.press("Control+d")
	await count(steps, 4, "steps")
	await page.keyboard.press("Control+x")
	await count(steps, 2, "steps")
	await page.keyboard.press("Control+v")
	await count(steps, 4, "steps")
	await page.keyboard.press("Control+z")
	await count(steps, 2, "steps")
})

await step("the right-click menu acts on what is under the pointer", async () => {
	await newBoard()
	await rectangle(300, 250)
	await page.mouse.click(700, 600)
	await page.mouse.click(360, 290, { button: "right" })
	await menu.waitFor()
	await shot(page, "menu")
	await page.getByTestId("board-menu-duplicate").click()
	await count(shapes, 2, "shapes")
	await menu.waitFor({ state: "detached" })
	await page.mouse.click(420, 330, { button: "right" })
	await page.getByTestId("board-menu-copy").click()
	await page.mouse.click(1340, 700, { button: "right" })
	await menu.waitFor()
	const b = await menu.boundingBox()
	assert.ok(b.x + b.width <= 1360 && b.y + b.height <= 860, "the menu stays on the screen")
	assert.equal(await page.getByTestId("board-menu-delete").count(), 0, "nothing is selected there")
	await page.getByTestId("board-menu-paste").click()
	await count(shapes, 3, "shapes")
	await page.mouse.click(700, 600, { button: "right" })
	await page.keyboard.press("Escape")
	await menu.waitFor({ state: "detached" })
	await page.mouse.click(700, 600, { button: "right" })
	await page.getByTestId("board-menu-comment").click()
	await marker.waitFor()
	await panel.getByTitle("Close comments").click()
	await count(marker, 0, "markers")
	await page.keyboard.press("Control+a")
	await page.mouse.click(360, 290, { button: "right" })
	await page.getByTestId("board-menu-delete").click()
	await count(shapes, 0, "shapes")
})

await step("words copied elsewhere paste as a text box; a shape copied after them pastes the shape", async () => {
	const paste = (text) =>
		page.evaluate((t) => {
			const data = new DataTransfer()
			data.setData("text/plain", t)
			document.body.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
		}, text)
	await newBoard()
	await paste("A sentence from a mail")
	await count(shapes, 1, "text box")
	assert.match(await shapes.first().textContent(), /A sentence from a mail/)
	await rectangle(300, 250)
	await page.mouse.click(360, 290)
	await page.keyboard.press("Control+c")
	await page.waitForTimeout(150)
	await page.keyboard.press("Control+v")
	await count(shapes, 3, "shapes")
	await paste("- one\n  - two\n  - three")
	await poll(async () => (await nodes.count()) >= 3, "a mind map from the outline")
})

await step("Enter types in the selected shape, and presses a button reached with Tab", async () => {
	await newBoard()
	await rectangle(300, 250)
	await page.mouse.click(360, 290)
	await page.keyboard.press("Enter")
	await page.locator(".ProseMirror").waitFor()
	await page.keyboard.type("Typed")
	await page.keyboard.press("Escape")
	await poll(async () => /Typed/.test(await shapes.first().textContent()), "the words")
	const copy = page.getByTestId("tile-duplicate")
	await page.keyboard.press("Tab") // from here on the focus is shown, as for a keyboard user
	await copy.focus()
	await page.keyboard.press("Enter")
	await count(shapes, 2, "shapes")
	// once the board is pressed the keys are the board's again
	await page.getByTestId("mindmap-tool").click()
	await page.keyboard.type("Idea")
	await page.keyboard.press("Escape")
	await page.keyboard.press("Shift+Tab")
	await page.getByTestId("mm-focus").focus()
	await page.mouse.click(...(await centre(nodes.first())))
	await page.keyboard.press("Tab")
	await page.getByTestId("map-node-input").waitFor()
	await page.keyboard.type("Branch")
	await page.keyboard.press("Escape")
	await count(nodes, 2, "nodes")
})

await step("picking a tool while typing keeps the words and arms the tool", async () => {
	await newBoard()
	await page.getByTestId("mindmap-tool").click()
	await page.getByTestId("map-node-input").waitFor()
	await page.keyboard.type("Kept")
	await page.getByTestId("comment-tool").click()
	await page.getByTestId("map-node-input").waitFor({ state: "detached" })
	assert.match(await nodes.first().textContent(), /Kept/)
	await page.keyboard.press("Escape")
})

await browser.close()
finish(A.problems)
