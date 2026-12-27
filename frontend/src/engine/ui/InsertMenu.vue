<script setup>
// The + at the end of the bottom toolbar: everything that is added now and then rather than all the
// time, so the bar itself stays short. Choosing icons swaps the list for the icon picker in place.
import { Popover } from "frappe-ui"
import { computed, nextTick, ref } from "vue"
import IconPicker from "./IconPicker.vue"
import ToolButton from "./ToolButton.vue"

const props = defineProps({ aiEnabled: { type: Boolean, default: false } })
const emit = defineEmits(["picture", "icon", "library", "ai"])

const choosingIcon = ref(false)
const items = computed(() => [
	{ id: "picture", label: "Picture", icon: "lucide-image", testid: "add-picture" },
	{ id: "icons", label: "Icon or emoji", icon: "lucide-smile-plus", testid: "icons-button" },
	{ id: "library", label: "Shape library", icon: "lucide-shapes", testid: "library-button" },
	...(props.aiEnabled
		? [{ id: "ai", label: "Create with AI", icon: "lucide-sparkles", testid: "ai-tool" }]
		: []),
])

const root = ref(null)
// Always opens on the list, even when the icon picker was the last thing shown.
const shown = (open) => open && (choosingIcon.value = false)

async function choose(id, close) {
	if (id === "icons") {
		choosingIcon.value = true
		return
	}
	close()
	await nextTick()
	// back on the button first, so a dialog that opens from here gives the focus back to it
	root.value?.querySelector("button")?.focus()
	emit(id)
}
function pickIcon(choice, close) {
	emit("icon", choice)
	close()
}
</script>

<template>
	<Popover placement="top" :offset="14" @update:show="shown">
		<template #target="{ togglePopover, isOpen }">
			<span ref="root" class="inline-flex">
				<ToolButton
					large
					icon="plus"
					title="Add more: picture, icon, shape library"
					:active="isOpen"
					:pressed="false"
					:aria-expanded="isOpen"
					data-testid="insert-button"
					@click="togglePopover()"
				/>
			</span>
		</template>
		<template #body-main="{ close }">
			<IconPicker v-if="choosingIcon" @pick="(choice) => pickIcon(choice, close)" />
			<div v-else class="flex w-48 flex-col p-1.5" data-testid="insert-menu">
				<button
					v-for="item in items"
					:key="item.id"
					type="button"
					class="flex items-center gap-2.5 rounded-md px-2 py-2 text-left text-sm text-ink-gray-8 hover:bg-surface-gray-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-outline-gray-5"
					:data-testid="item.testid"
					@click="choose(item.id, close)"
				>
					<span :class="item.icon" class="h-4 w-4 text-ink-gray-6" aria-hidden="true" />
					{{ item.label }}
				</button>
			</div>
		</template>
	</Popover>
</template>
