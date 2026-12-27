<script setup>
// A short card of the things worth knowing on a first board, opened from the help menu.
defineProps({ modelValue: { type: Boolean, default: false } })
const emit = defineEmits(["update:modelValue"])

const TIPS = [
	["Add something", "Pick a shape from the bar at the bottom, then click or drag on the board."],
	["Draw", "Press P for the pen, E for the eraser, Shift+L for a laser pointer."],
	["Connect", "Hover over a shape and click an arrow around it, or press L to draw a line."],
	["Mind map and flowchart", "Press M for a mind map and Shift+F for a flowchart."],
	["Move around", "Hold Space and drag, scroll to pan, Ctrl and scroll to zoom."],
	["Everything", "Press ? to see every shortcut."],
]
</script>

<template>
	<aside
		v-if="modelValue"
		class="absolute bottom-32 right-3 z-20 w-72 rounded-xl border border-outline-gray-2 bg-surface-white p-4 text-sm shadow-xl lg:bottom-20"
		role="dialog"
		aria-label="Quick tips"
		data-testid="quick-tips"
		data-print="hide"
		@pointerdown.stop
		@dblclick.stop
	>
		<h2 class="text-base font-semibold text-ink-gray-9">Getting started</h2>
		<ul class="mt-2 space-y-2">
			<li v-for="[title, text] in TIPS" :key="title">
				<span class="font-medium text-ink-gray-8">{{ title }}.</span>{{ " "
				}}<span class="text-ink-gray-6">{{ text }}</span>
			</li>
		</ul>
		<button
			type="button"
			class="mt-3 rounded-md bg-surface-gray-7 px-3 py-1.5 text-sm text-ink-white hover:bg-surface-gray-6 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-5"
			data-testid="tips-close"
			@click="emit('update:modelValue', false)"
		>
			Got it
		</button>
	</aside>
</template>
