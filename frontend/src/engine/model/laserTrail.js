// The laser's trail as ONE filled shape: round and full at the pointer, thinning to nothing behind it.
// Drawn as separate see-through lines, their round ends overlapped and the trail looked like a row of
// dots; one shape has one even colour.

export const TRAIL_MS = 900

const between = (a, b, k) => ({
	x: a.x + (b.x - a.x) * k,
	y: a.y + (b.y - a.y) * k,
	t: a.t + (b.t - a.t) * k,
})

// The places the pointer was, as a curve instead of corners: from the middle of one stretch to the
// middle of the next, bending round the point between them. ``step`` is how far apart samples may be.
export function smoothTrail(points, step) {
	if (points.length < 3) return [...points]
	const out = [points[0]]
	let from = points[0]
	for (let i = 1; i < points.length - 1; i++) {
		const bend = points[i]
		const to = i === points.length - 2 ? points[i + 1] : between(bend, points[i + 1], 0.5)
		const length =
			Math.hypot(bend.x - from.x, bend.y - from.y) + Math.hypot(to.x - bend.x, to.y - bend.y)
		const parts = Math.min(24, Math.max(1, Math.ceil(length / step)))
		for (let k = 1; k <= parts; k++)
			out.push(
				between(between(from, bend, k / parts), between(bend, to, k / parts), k / parts),
			)
		from = to
	}
	return out
}

const n = (value) => Math.round(value * 100) / 100

// A disc, and the band joining two discs. All run the same way round, so that where they overlap
// they add up to one shape, whatever turns the trail takes.
const disc = ({ x, y, r }) =>
	`M${n(x - r)} ${n(y)}a${n(r)} ${n(r)} 0 1 1 ${n(r * 2)} 0a${n(r)} ${n(r)} 0 1 1 ${n(-r * 2)} 0Z`
function band(a, b) {
	const length = Math.hypot(b.x - a.x, b.y - a.y)
	if (length < 1e-6) return ""
	const nx = -(b.y - a.y) / length
	const ny = (b.x - a.x) / length
	return (
		`M${n(a.x - nx * a.r)} ${n(a.y - ny * a.r)}L${n(b.x - nx * b.r)} ${n(b.y - ny * b.r)}` +
		`L${n(b.x + nx * b.r)} ${n(b.y + ny * b.r)}L${n(a.x + nx * a.r)} ${n(a.y + ny * a.r)}Z`
	)
}

// What to draw at the time ``now``: {d, head}. ``radius`` is the trail's half width at the pointer and
// ``step`` the sample distance, both in board units.
export function laserTrail(points, now, { radius, step }) {
	if (!points.length) return { d: "", head: null }
	const path = smoothTrail(points, step)
	const shown = []
	for (let i = 0; i < path.length; i++) {
		const p = path[i]
		if (p.t > now) {
			// a point still to come (someone else's laser is shown a moment late, to glide)
			const before = path[i - 1]
			if (before && p.t > before.t)
				shown.push(between(before, p, (now - before.t) / (p.t - before.t)))
			break
		}
		shown.push(p)
	}
	const head = shown[shown.length - 1] || path[0]
	const discs = shown
		.filter((p) => now - p.t < TRAIL_MS)
		.map((p) => ({ x: p.x, y: p.y, r: radius * (1 - Math.max(0, now - p.t) / TRAIL_MS) }))
	let d = ""
	for (let i = 0; i < discs.length; i++) {
		if (discs[i].r < radius * 0.02) continue
		d += disc(discs[i]) + (i ? band(discs[i - 1], discs[i]) : "")
	}
	return { d, head }
}
