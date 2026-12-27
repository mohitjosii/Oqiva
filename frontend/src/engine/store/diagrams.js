// Copies of flowchart steps and mind map branches, for duplicate, copy, cut and paste. Taking a copy
// and placing it are two steps, because a copy may be placed later, on another board, or after its
// original is gone.

import { newId } from "../model/ids"
import { MAX_NODES as MAX_FLOW_NODES } from "../modes/flowchart/model"

const deep = (value) => JSON.parse(JSON.stringify(value))
const byOrder = (a, b) => a.order - b.order

// What ``ids`` holds of the diagrams: {flows: [{chart, nodes, edges, whole}], branches: [{map, top,
// nodes, links}]}. An arrow comes along when both its steps do; a node brings what grows from it.
export function takeDiagrams(store, ids) {
	const chosen = new Set(ids)
	const flows = []
	for (const chart of store.charts.value) {
		const all = store.nodesOfChart(chart.id)
		const nodes = all.filter((n) => chosen.has(n.id))
		if (!nodes.length) continue
		const own = new Set(nodes.map((n) => n.id))
		const edges = store.edgesOfChart(chart.id).filter((e) => own.has(e.from) && own.has(e.to))
		flows.push(deep({ chart, nodes, edges, whole: nodes.length === all.length }))
	}
	const branches = []
	for (const map of store.maps.value) {
		const all = store.nodesOfMap(map.id)
		if (!all.some((n) => chosen.has(n.id))) continue
		const byId = new Map(all.map((n) => [n.id, n]))
		const kids = new Map()
		for (const n of all) kids.set(n.parentId, [...(kids.get(n.parentId) || []), n])
		const covered = (node) => {
			for (let p = byId.get(node.parentId); p; p = byId.get(p.parentId))
				if (chosen.has(p.id)) return true
			return false
		}
		for (const top of all.filter((n) => chosen.has(n.id) && !covered(n)).sort(byOrder)) {
			const nodes = []
			const stack = [top]
			while (stack.length) {
				const node = stack.pop()
				nodes.push(node)
				stack.push(...(kids.get(node.id) || []))
			}
			const own = new Set(nodes.map((n) => n.id))
			const links = store
				.crosslinksOfMap(map.id)
				.filter((l) => own.has(l.from) && own.has(l.to))
			branches.push(deep({ map, top: top.id, nodes, links }))
		}
	}
	return { flows, branches }
}

// The operations that put a copy on the board, and what to select. A few steps of a chart (or a
// branch of a map) go into the same chart or map while it is there; a whole one, or a part whose
// original is gone, becomes a chart or map of its own.
export function placeDiagrams(store, taken, offset) {
	const add = { charts: [], flownodes: [], flowedges: [], maps: [], mapnodes: [], crosslinks: [] }
	const select = []
	for (const { chart, nodes, edges, whole } of taken.flows) {
		const fits =
			!whole &&
			store.getChart(chart.id) &&
			store.nodesOfChart(chart.id).length + nodes.length <= MAX_FLOW_NODES
		const chartId = fits ? chart.id : newId()
		if (!fits) add.charts.push({ ...deep(chart), id: chartId })
		const ids = new Map(nodes.map((n) => [n.id, newId()]))
		for (const n of nodes) {
			const id = ids.get(n.id)
			add.flownodes.push({
				...deep(n),
				id,
				chartId,
				x: n.x + offset,
				y: n.y + offset,
				manual: true,
			})
			select.push(id)
		}
		for (const e of edges)
			add.flowedges.push({
				...deep(e),
				id: newId(),
				chartId,
				from: ids.get(e.from),
				to: ids.get(e.to),
			})
	}
	const ends = new Map() // the last place taken under each parent, for several copies at once
	for (const { map, top, nodes, links } of taken.branches) {
		const parentId = nodes.find((n) => n.id === top).parentId
		const parent = parentId && store.getMapNode(parentId)
		const mapId = parent ? parent.mapId : newId()
		const ids = new Map(nodes.map((n) => [n.id, newId()]))
		if (!parent)
			add.maps.push({
				...deep(map),
				id: mapId,
				rootId: ids.get(top),
				origin: { x: map.origin.x + offset, y: map.origin.y + offset },
			})
		let order = 0
		if (parent) {
			const siblings = store.nodesOfMap(mapId).filter((n) => n.parentId === parentId)
			order = ends.get(parentId) ?? Math.max(-1, ...siblings.map((n) => n.order))
			ends.set(parentId, ++order)
		}
		for (const n of nodes)
			add.mapnodes.push({
				...deep(n),
				id: ids.get(n.id),
				mapId,
				...(n.id === top
					? { parentId: parent ? parentId : null, order }
					: { parentId: ids.get(n.parentId) }),
			})
		for (const l of links)
			add.crosslinks.push({
				...deep(l),
				id: newId(),
				mapId,
				from: ids.get(l.from),
				to: ids.get(l.to),
			})
		select.push(ids.get(top))
	}
	const ops = Object.entries(add)
		.filter(([, items]) => items.length)
		.map(([list, items]) => ({ t: "add", list, items }))
	return { ops, select }
}

// What a move of ``ids`` takes with it on the diagram side: steps, and a whole map when its central
// idea is chosen (the other nodes are placed by the map's own layout, so they cannot be moved alone).
export function movableDiagramIds(store, ids) {
	const out = []
	for (const id of ids) {
		if (store.getFlowNode(id)) out.push(id)
		const node = store.getMapNode(id)
		if (node && !node.parentId && store.getMap(node.mapId)) out.push(node.mapId)
	}
	return [...new Set(out)]
}

// The change that moves one of those by (dx, dy) from where it was (``item``).
export const movedPatch = (item, dx, dy) =>
	item.origin
		? { origin: { x: Math.round(item.origin.x + dx), y: Math.round(item.origin.y + dy) } }
		: { x: Math.round(item.x + dx), y: Math.round(item.y + dy), manual: true }
