<script setup>
import { Button, toast } from "frappe-ui"
import { computed, ref, watch } from "vue"
import { useRoute } from "vue-router"
import BoardActionDialogs from "@/components/BoardActionDialogs.vue"
import BoardGrid from "@/components/BoardGrid.vue"
import EmptyState from "@/components/EmptyState.vue"
import ErrorState from "@/components/ErrorState.vue"
import PageHeader from "@/components/PageHeader.vue"
import ViewToggle from "@/components/ViewToggle.vue"
import { useBoardActions } from "@/composables/useBoardActions"
import { useBoardList } from "@/composables/useBoardList"
import { findWorkspace, session } from "@/data/session"
import { api } from "@/data/api"
import { loadProjects } from "@/data/projects"
import { messageFor } from "@/utils/errors"
import { workspacePowers } from "@/utils/roles"

const props = defineProps({ scope: { type: String, required: true } })
const route = useRoute()

const COPY = {
	all: {
		title: "All boards",
		subtitle: "Every board in this workspace, newest changes first.",
		icon: "grid",
		empty: "No boards yet",
		hint: "Create a board, or start from a template.",
	},
	recent: {
		title: "Recent",
		subtitle: "Boards you opened lately.",
		icon: "clock",
		empty: "Nothing opened yet",
		hint: "Boards you open show up here, newest first.",
	},
	favorites: {
		title: "Favorites",
		subtitle: "Boards you starred.",
		icon: "star",
		empty: "No favorites yet",
		hint: "Star a board from its menu to keep it close.",
	},
	shared: {
		title: "Shared with me",
		subtitle: "Boards other people shared with you.",
		icon: "share-2",
		empty: "Nothing shared with you",
		hint: "When someone shares a board with you, it appears here.",
	},
	archived: {
		title: "Archive",
		subtitle: "Boards you put away. They are hidden from the other lists.",
		icon: "archive",
		empty: "The archive is empty",
		hint: "Archive a board from its menu to tidy up without deleting it.",
	},
	trash: {
		title: "Trash",
		icon: "trash-2",
		empty: "Trash is empty",
		hint: "Boards you delete wait here until they are removed for good.",
	},
}
const copy = computed(() => COPY[props.scope])
const subtitle = computed(
	() =>
		copy.value.subtitle ||
		`Boards stay here for ${session.limits.trash_retention_days || 30} days, then they are deleted for good.`,
)

const { boards, hasMore, loading, error, load, loadMore } = useBoardList(() => ({
	scope: props.scope,
	workspace: route.params.workspace,
	limit: 24,
}))
const actions = useBoardActions(load)

// Archive and Trash list projects too, so a project put away can be brought back from the app.
const projects = ref([])
const powers = computed(() => workspacePowers(findWorkspace(route.params.workspace)))
async function loadPutAway() {
	projects.value = []
	if (!["archived", "trash"].includes(props.scope)) return
	try {
		const rows = await api("project.list_projects", {
			workspace: route.params.workspace,
			...(props.scope === "trash" ? { trashed: true } : { include_archived: true }),
		})
		projects.value = props.scope === "trash" ? rows : rows.filter((p) => p.archived)
	} catch {
		projects.value = [] // the boards below still show; the page reports their own errors
	}
}
async function bringBack(project) {
	try {
		if (props.scope === "trash") await api("project.restore_project", { project: project.name })
		else await api("project.archive_project", { project: project.name, archived: false })
		toast.success(props.scope === "trash" ? "Project restored" : "Project unarchived")
		await Promise.all([loadPutAway(), load(), loadProjects(route.params.workspace)])
	} catch (error) {
		toast.error(messageFor(error))
	}
}
const mayBringBack = (project) =>
	props.scope === "trash" ? project.can_restore : powers.value.canArchiveProjects

watch(
	() => [props.scope, route.params.workspace],
	() => {
		load()
		loadPutAway()
	},
	{ immediate: true },
)
</script>

<template>
	<div>
		<PageHeader :title="copy.title" :subtitle="subtitle">
			<template #actions><ViewToggle /></template>
		</PageHeader>

		<section v-if="projects.length" class="mb-8" aria-labelledby="put-away-projects">
			<h2 id="put-away-projects" class="mb-3 text-sm font-semibold text-ink-gray-7">
				Projects
			</h2>
			<ul class="grid grid-cols-[repeat(auto-fill,minmax(16rem,1fr))] gap-3">
				<li
					v-for="project in projects"
					:key="project.name"
					class="flex items-center justify-between gap-3 rounded-lg border border-outline-gray-2 bg-surface-white px-3.5 py-3"
					data-testid="put-away-project"
				>
					<span class="min-w-0">
						<span class="block truncate text-sm font-medium text-ink-gray-9">{{
							project.project_name
						}}</span>
						<span class="block text-xs text-ink-gray-5"
							>{{ project.board_count }}
							{{ project.board_count === 1 ? "board" : "boards" }}</span
						>
					</span>
					<Button
						v-if="mayBringBack(project)"
						variant="subtle"
						:label="scope === 'trash' ? 'Restore' : 'Unarchive'"
						@click="bringBack(project)"
					/>
				</li>
			</ul>
		</section>

		<ErrorState v-if="error" :error="error" @retry="load" />
		<p
			v-else-if="loading && !boards.length"
			class="py-10 text-center text-sm text-ink-gray-5"
			role="status"
		>
			Loading…
		</p>
		<EmptyState
			v-else-if="!boards.length && !projects.length"
			:icon="copy.icon"
			:title="copy.empty"
			:description="copy.hint"
		/>
		<template v-else-if="boards.length">
			<BoardGrid :boards="boards" :scope="scope" @action="actions.run" />
			<div v-if="hasMore" class="mt-6 flex justify-center">
				<Button label="Load more" :loading="loading" @click="loadMore" />
			</div>
		</template>

		<BoardActionDialogs :actions="actions" />
	</div>
</template>
