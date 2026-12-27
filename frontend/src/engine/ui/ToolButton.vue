<script setup>
// One button of the bottom toolbar: an icon, with a small caret when it opens a menu. A fixed
// size, so the buttons never crowd or overlap whatever their icons are.
import { FeatherIcon } from "frappe-ui"

defineProps({
	icon: { type: String, default: null }, // a feather icon name, or a lucide-… class
	label: { type: String, default: null }, // text instead of an icon (the zoom level)
	title: { type: String, required: true },
	active: { type: Boolean, default: false },
	disabled: { type: Boolean, default: false },
	caret: { type: Boolean, default: false },
	large: { type: Boolean, default: false }, // the main toolbar
	pressed: { type: Boolean, default: undefined },
})
</script>

<template>
	<button
		type="button"
		class="inline-flex shrink-0 items-center justify-center gap-0.5 rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-5 disabled:pointer-events-none disabled:opacity-40"
		:class="[
			active ? 'bg-blue-600 text-white' : 'text-ink-gray-8 hover:bg-surface-gray-2',
			large ? 'h-10' : 'h-8',
			label
				? 'min-w-[3rem] px-1.5 text-sm'
				: large
					? caret
						? 'w-[3.25rem]'
						: 'w-10'
					: caret
						? 'w-11'
						: 'w-8',
		]"
		:title="title"
		:aria-label="title"
		:aria-pressed="pressed ?? (active || undefined)"
		:disabled="disabled"
	>
		<span v-if="label" class="tabular-nums">{{ label }}</span>
		<span
			v-else-if="icon && icon.startsWith('lucide-')"
			class="block"
			:class="[icon, large ? 'h-5 w-5' : 'h-[18px] w-[18px]']"
			aria-hidden="true"
		/>
		<FeatherIcon
			v-else
			:name="icon"
			:class="large ? 'h-5 w-5' : 'h-[18px] w-[18px]'"
			aria-hidden="true"
		/>
		<FeatherIcon
			v-if="caret"
			name="chevron-down"
			:class="active ? 'text-white' : 'text-ink-gray-5'"
			class="h-3 w-3"
			aria-hidden="true"
		/>
	</button>
</template>
