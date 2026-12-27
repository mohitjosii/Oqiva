<script setup>
// The "?" beside the zoom buttons: the shortcuts list, and the few tips that get a new person going.
// Phones have no keyboard, so it is left off there.
import { Dropdown } from "frappe-ui"
import ToolButton from "./ToolButton.vue"

const emit = defineEmits(["shortcuts", "tips"])
const options = [
	{ label: "Quick tips", icon: "lightbulb", onClick: () => emit("tips") },
	{ label: "Keyboard shortcuts", icon: "command", onClick: () => emit("shortcuts") },
]
</script>

<template>
	<div class="hidden md:block">
		<Dropdown :options="options" placement="right">
			<ToolButton
				icon="help-circle"
				title="Help: tips and shortcuts"
				data-testid="help-button"
			/>
		</Dropdown>
	</div>
</template>
