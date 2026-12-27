<script setup>
// One line that says what to do next, for the tools where the board does not show it. It is there
// only while the tool is in hand, so it can neither pile up nor outstay the thing it explains.
import { computed } from "vue"

const props = defineProps({ store: { type: Object, required: true } })
const hint = computed(() => {
	const { tool, painter } = props.store.state
	if (tool === "comment") return "Click a shape, or any place on the board, to comment on it."
	if (painter) return "Click another object to give it the same look."
	return null
})
</script>

<template>
	<div
		v-if="hint"
		class="pointer-events-none absolute bottom-36 left-1/2 z-10 w-max max-w-[90%] -translate-x-1/2 rounded-full bg-gray-900 px-4 py-1.5 text-center text-sm text-white shadow lg:bottom-24"
		role="status"
		data-testid="tool-hint"
		data-print="hide"
	>
		{{ hint }} <span class="text-gray-400">Esc to stop</span>
	</div>
</template>
