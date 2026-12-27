import { describe, expect, it } from "vitest"
import { TRAIL_MS, laserTrail, smoothTrail } from "./laserTrail"

const size = { radius: 4, step: 3 }
const corner = [
	{ x: 0, y: 0, t: 0 },
	{ x: 100, y: 0, t: 50 },
	{ x: 100, y: 100, t: 100 },
]
const turn = (a, b, c) =>
	Math.abs(
		Math.atan2(
			(b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x),
			(b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y),
		),
	)

describe("the laser's trail", () => {
	it("rounds corners, closely sampled, from the first place to the last", () => {
		const path = smoothTrail(corner, 3)
		expect(path[0]).toMatchObject({ x: 0, y: 0 })
		expect(path.at(-1)).toMatchObject({ x: 100, y: 100, t: 100 })
		for (let i = 1; i < path.length - 1; i++)
			expect(turn(path[i - 1], path[i], path[i + 1])).toBeLessThan(0.3)
		for (let i = 1; i < path.length; i++) expect(path[i].t).toBeGreaterThan(path[i - 1].t)
	})
	it("is widest at the pointer, thins behind it, and is gone after its time", () => {
		const widths = [...laserTrail(corner, 100, size).d.matchAll(/a([\d.]+) /g)].map(
			(m) => +m[1],
		)
		expect(widths.at(-1)).toBe(4)
		expect(widths[0]).toBeLessThan(4)
		expect(laserTrail(corner, 100 + TRAIL_MS, size)).toMatchObject({
			d: "",
			head: { x: 100, y: 100 },
		})
	})
	it("glides between two places that arrive apart", () => {
		const pair = corner.slice(0, 2)
		expect(laserTrail(pair, 25, size).head).toMatchObject({ x: 50, y: 0 })
		expect(laserTrail(pair, -10, size).head).toMatchObject({ x: 0, y: 0 })
	})
	it("copes with one place, a repeated place and none", () => {
		expect(laserTrail([], 0, size)).toEqual({ d: "", head: null })
		expect(laserTrail([corner[0]], 0, size).d).not.toMatch(/NaN/)
		expect(laserTrail([corner[0], corner[0], corner[0]], 0, size).d).not.toMatch(/NaN/)
	})
})
