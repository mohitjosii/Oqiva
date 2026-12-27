// Words copied from somewhere else, as a text box: as wide as its longest line up to a readable
// width, and as tall as it needs.

import { createObject } from "../model/factories"
import { autoHeight, MIN_TEXT_BOX_HEIGHT } from "../text/fit"

export const PASTE_LIMIT = 5000
const MAX_WIDTH = 480
const ROOM = 24 // so the longest line does not wrap by a hair

export function pastedText(raw, { theme, z, center, measure }) {
	const lines = String(raw ?? "")
		.replace(/\r\n?/g, "\n")
		.trim()
		.slice(0, PASTE_LIMIT)
		.split("\n")
	if (!lines.some((line) => line.trim())) return null
	const object = createObject(
		"text",
		{ x: 0, y: 0, w: 160, h: MIN_TEXT_BOX_HEIGHT },
		{ theme, z },
	)
	object.text = { ...object.text, paragraphs: lines.map((t) => ({ runs: t ? [{ t }] : [] })) }
	const style = { size: object.text.size }
	const widest = Math.max(...lines.map((line) => measure(line, style)))
	object.w = Math.min(MAX_WIDTH, Math.max(60, Math.ceil(widest) + ROOM))
	object.h = autoHeight(object, measure) || object.h
	object.x = Math.round(center.x - object.w / 2)
	object.y = Math.round(center.y - object.h / 2)
	return object
}
