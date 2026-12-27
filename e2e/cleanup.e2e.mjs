// The bugs fixed in the clean-up pass, each by the steps a person would take: Delete and Duplicate on
// the selection bar (also on a phone), Delete after typing in a side field, one question and one undo
// for a mixed Delete, "no" keeping everything, copying a mind map node on a plain http page, text kept
// when leaving a board, a board that belongs to no other, and projects coming back from Trash and Archive.
import assert from "node:assert/strict"
import { BASE, credentials, finish, launch, shot, signedIn, step } from "./lib.mjs"
import { makePng } from "./png.mjs"

const creds = credentials()
const browser = await launch()
const A = await signedIn(browser, creds.a)
const { page } = A
const stamp = Date.now().toString(36)
const canvas = page.locator('[data-testid="board-canvas"]').first()
const shapes = page.locator('[data-testid="objects"] > g')
const nodes = page.locator("[data-mmnode]")
const steps = page.locator("[data-flownode]")
const saves = []
page.on("response", (r) => {
	if (r.url().includes("board.save_document")) saves.push({ status: r.status(), body: r.request().postDataJSON() })
})
const poll = async (check, what, ms = 10000) => {
	const end = Date.now() + ms
	while (Date.now() < end) {
		if (await check()) return
		await new Promise((r) => setTimeout(r, 100))
	}
	throw new Error(`Timed out waiting for ${what}`)
}
const count = (locator, n, what) => poll(async () => (await locator.count()) === n, `${n} ${what}`)
const saved = () => poll(async () => /Saved/.test(await page.getByTestId("save-status").innerText()), "Saved", 20000)
let home
async function newBoard() {
	await page.goto(home)
	await page.getByRole("button", { name: "New board" }).first().click()
	await page.waitForURL(/\/oqiva\/board\//)
	await canvas.waitFor()
	await page.waitForTimeout(400)
	return page.url().split("/board/")[1]
}
async function rectangle(x, y) {
	const before = await shapes.count()
	await page.keyboard.press("Escape")
	await page.keyboard.press("r")
	await page.mouse.move(x, y)
	await page.mouse.down()
	await page.mouse.move(x + 120, y + 80, { steps: 4 })
	await page.mouse.up()
	await count(shapes, before + 1, "shapes")
	await page.keyboard.press("Escape")
}
async function mindMap() {
	await page.keyboard.press("Escape")
	await page.getByTestId("mindmap-tool").click()
	await page.getByTestId("map-node-input").waitFor()
	await page.keyboard.type("Idea")
	await page.keyboard.press("Tab")
	await page.keyboard.type("Branch")
	await page.keyboard.press("Escape")
	await count(nodes, 2, "nodes")
}
const question = page.getByRole("dialog").filter({ hasText: "Are you sure?" })

await step("setup: a workspace", async () => {
	await page.goto(`${BASE}/oqiva/welcome`)
	await page.getByRole("button", { name: "Continue" }).click()
	await page.waitForURL(/\/oqiva\/w\//)
	home = page.url()
})

await step("the selection bar duplicates and deletes a shape", async () => {
	await newBoard()
	await rectangle(300, 250)
	await page.mouse.click(360, 290)
	await page.getByTestId("tile-duplicate").click()
	await count(shapes, 2, "shapes")
	await page.getByTestId("tile-delete").click()
	await count(shapes, 1, "shapes")
})

await step("on a phone the bar stays on the screen and Delete can be reached", async () => {
	await page.keyboard.press("Control+a")
	await page.getByTestId("right-palette").waitFor()
	await page.setViewportSize({ width: 375, height: 740 })
	await page.waitForTimeout(300)
	const box = await page.getByTestId("right-palette").boundingBox()
	assert.ok(box.x >= 0 && box.x + box.width <= 375, `inside the screen: ${JSON.stringify(box)}`)
	await shot(page, "cleanup-phone")
	await page.getByTestId("tile-delete").click()
	await count(shapes, 0, "shapes")
	await page.setViewportSize({ width: 1360, height: 860 })
})

await step("Delete works on a shape clicked right after typing in the Link field", async () => {
	await rectangle(300, 250)
	await rectangle(700, 450)
	await page.mouse.click(360, 290)
	await page.getByRole("button", { name: "Link", exact: true }).click()
	await page.getByTestId("link-url").fill("https://example.com")
	await page.mouse.click(760, 490)
	await page.waitForTimeout(200)
	await page.keyboard.press("Delete")
	await count(shapes, 1, "shapes")
})

await step("a picture has no text editor", async () => {
	await page.getByTestId("picture-input").setInputFiles({ name: "p.png", mimeType: "image/png", buffer: makePng(200, 120, [200, 30, 30]) })
	await count(shapes, 2, "shapes")
	await page.keyboard.press("Escape")
	const b = await shapes.last().locator("image").boundingBox()
	await page.mouse.dblclick(b.x + b.width / 2, b.y + b.height / 2)
	await page.waitForTimeout(300)
	assert.equal(await page.locator(".ProseMirror").count(), 0)
})

await step("the last node of a mind map can be deleted, and Undo brings the map back", async () => {
	await newBoard()
	await mindMap()
	await nodes.filter({ hasText: "Idea" }).click()
	await page.keyboard.press("Delete")
	await question.getByRole("button", { name: "Confirm" }).click()
	await count(nodes, 0, "nodes")
	await question.waitFor({ state: "detached" })
	await page.keyboard.press("Control+z")
	await count(nodes, 2, "nodes")
})

await step("closing the question keeps the shapes and the map", async () => {
	await rectangle(250, 150)
	for (const close of [
		() => question.getByRole("button").first().click(), // the X
		() => page.keyboard.press("Escape"),
	]) {
		await page.keyboard.press("Control+a")
		await page.keyboard.press("Delete")
		await question.waitFor()
		await close()
		await question.waitFor({ state: "detached" })
		await page.waitForTimeout(200)
		assert.equal(await shapes.count(), 1)
		assert.equal(await nodes.count(), 2)
	}
})

await step("Select all then Delete asks once and clears everything; one Undo brings it all back", async () => {
	await page.keyboard.press("Escape")
	await page.getByTestId("flowchart-tool").click()
	await page.getByTestId("flow-input").waitFor()
	await page.keyboard.press("Escape")
	await count(steps, 2, "steps")
	await page.keyboard.press("Control+a")
	await page.keyboard.press("Delete")
	await question.getByRole("button", { name: "Confirm" }).click()
	await count(shapes, 0, "shapes")
	await count(nodes, 0, "nodes")
	await count(steps, 0, "steps")
	await question.waitFor({ state: "detached" })
	await page.keyboard.press("Control+z")
	await count(shapes, 1, "shapes")
	await count(nodes, 2, "nodes")
	await count(steps, 2, "steps")
})

await step("on a plain http page a copied mind map node pastes as a branch", async () => {
	await page.addInitScript(() => {
		Object.defineProperty(navigator, "clipboard", { value: undefined })
	})
	await newBoard()
	await mindMap()
	assert.equal(await page.evaluate(() => navigator.clipboard), undefined)
	await nodes.filter({ hasText: "Branch" }).click()
	await page.keyboard.press("Control+c")
	await nodes.filter({ hasText: "Idea" }).click()
	await page.keyboard.press("Control+v")
	await count(nodes, 3, "nodes")
	assert.equal(await nodes.filter({ hasText: "Branch" }).count(), 2)
})

await step("text being typed is kept when leaving, and every save names its own board", async () => {
	const board = await newBoard()
	await rectangle(400, 300)
	await saved()
	saves.length = 0
	await page.mouse.dblclick(460, 340)
	await page.locator(".ProseMirror").waitFor()
	await page.keyboard.type("half a sentence")
	await page.goBack() // inside the app: the editor closes with the text still open
	await page.waitForURL(/\/oqiva\/w\//)
	await page.waitForTimeout(1500)
	assert.ok(saves.length, "it was saved")
	for (const save of saves) {
		assert.equal(save.status, 200)
		assert.equal(save.body.board, board)
	}
	await page.goto(`${BASE}/oqiva/board/${board}`)
	await canvas.waitFor()
	await poll(async () => (await page.getByTestId("objects").first().textContent()).replace(/\s/g, "").includes("halfasentence"), "the text")
})

await step("every board can be reached from All boards", async () => {
	await page.goto(home)
	await page.getByRole("link", { name: "All boards" }).click()
	await page.waitForURL(/\/boards$/)
	await page.getByRole("button", { name: /^Actions for/ }).first().waitFor()
})

await step("Delete then Enter deletes, for a mind map and a flowchart; Escape keeps", async () => {
	await newBoard()
	await mindMap()
	await page.keyboard.press("Control+a")
	await page.keyboard.press("Delete")
	await question.waitFor()
	await page.keyboard.press("Escape")
	await question.waitFor({ state: "detached" })
	await count(nodes, 2, "nodes")
	await page.keyboard.press("Delete")
	await question.waitFor()
	await page.waitForTimeout(100)
	await page.keyboard.press("Enter")
	await count(nodes, 0, "nodes")
	await question.waitFor({ state: "detached" })
	await page.keyboard.press("Shift+F")
	await count(steps, 2, "steps")
	await page.waitForTimeout(200)
	await page.keyboard.press("Escape")
	await page.keyboard.press("Control+a")
	await page.keyboard.press("Delete")
	await question.waitFor()
	await page.waitForTimeout(100)
	await page.keyboard.press("Enter")
	await count(steps, 0, "steps")
})

await step("a project comes back from Archive and from Trash", async () => {
	const name = `Plan ${stamp}`
	await page.goto(home)
	await page.getByRole("button", { name: "New project" }).first().click()
	await page.getByRole("dialog").getByRole("textbox").first().fill(name)
	await page.getByRole("dialog").getByRole("button", { name: /Create|Save/ }).click()
	await page.waitForURL(/\/p\//)
	const project = page.url()
	const mine = page.getByTestId("put-away-project").filter({ hasText: name })
	for (const [method, body, place, back] of [
		["archive_project", { archived: true }, "Archive", "Unarchive"],
		["trash_project", {}, "Trash", "Restore"],
	]) {
		const token = await page.evaluate(() => window.csrf_token)
		const sent = await page.context().request.post(`${BASE}/api/method/oqiva.api.project.${method}`, {
			data: { project: project.split("/p/")[1], ...body },
			headers: { "X-Frappe-CSRF-Token": token },
		})
		assert.ok(sent.ok(), `${method}: ${sent.status()}`)
		await page.goto(home)
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: place }).click()
		await mine.getByRole("button", { name: back }).click()
		await mine.waitFor({ state: "detached" })
		await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name }).waitFor()
	}
})

await browser.close()
finish(A.problems)
