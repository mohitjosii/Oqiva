<script setup>
import { Avatar, Badge, Button, FeatherIcon, toast } from "frappe-ui"
import { computed, ref, watch } from "vue"
import { useRoute, useRouter } from "vue-router"
import BoardTitle from "@/components/BoardTitle.vue"
import ErrorState from "@/components/ErrorState.vue"
import NotificationBell from "@/components/NotificationBell.vue"
import RecoveryVersions from "@/components/RecoveryVersions.vue"
import ShareDialog from "@/components/ShareDialog.vue"
import { useAsync } from "@/composables/useAsync"
import { api, upload } from "@/data/api"
import { getSocket } from "@/data/socket"
import { findWorkspace, homeWorkspace, session } from "@/data/session"
import BoardEditor from "@/engine/BoardEditor.vue"
import { parseDocument } from "@/engine/model/schema"
import SaveIndicator from "@/engine/ui/SaveIndicator.vue"
import { messageFor } from "@/utils/errors"

const route = useRoute()
const router = useRouter()
const boardName = computed(() => route.params.board)

// The board to open is passed in rather than read from the route when the request is sent: by
// then the person may already have gone elsewhere, and the route would have no board in it.
const board = useAsync((name) => api("board.open_board", { board: name }))
const content = useAsync((name) => api("board.load_document", { board: name }))
const status = ref({ status: "saved", message: "" })

async function open(name) {
	if (!name) return
	status.value = { status: "saved", message: "" }
	board.data.value = null // never show the previous board's content while this one loads
	content.data.value = null
	await board.run(name)
	if (board.data.value && route.params.board === name) await content.run(name)
}

// Going straight from one board to another reuses this page, so follow the route.
watch(boardName, open, { immediate: true })

const RECOVERY = {
	corrupt: {
		title: "This board's content can't be read",
		text: "It is stored, but it isn't a board Oqiva understands. Nothing has been changed, and it is not opened so that it can't be overwritten with a blank board.",
	},
	too_new: {
		title: "This board needs a newer version of Oqiva",
		text: "It was saved by a newer version of the app. Update Oqiva to open it.",
	},
}

// What the editor is given, or the reason it cannot be opened.
const prepared = computed(() => {
	const loaded = content.data.value
	if (!loaded) return null
	// The board this editor belongs to, fixed now: the editor's last save runs after the route has
	// moved on (to Home, or to another board), and must still go to this board.
	const boardId = boardName.value
	if (loaded.recovery) return { recovery: loaded.recovery }
	try {
		const { document } = parseDocument(loaded.document)
		return {
			host: {
				document,
				revision: loaded.revision,
				capabilities: loaded.capabilities,
				limits: loaded.limits,
				api: {
					save: ({ document: json, crdtState, baseRevision, saveId, resync }) =>
						api("board.save_document", {
							board: boardId,
							document: json,
							base_revision: baseRevision,
							save_id: saveId,
							crdt_state: crdtState,
							resync: resync ? 1 : 0,
						}),
					getRevision: () => api("board.get_revision", { board: boardId }),
				},
				collab: {
					board: boardId,
					state: loaded.crdt_state || "",
					socket: getSocket(),
					user: {
						id: session.user.name,
						name: session.user.full_name || session.user.name,
						image: session.user.user_image,
					},
					fetchState: () => api("board.get_crdt_state", { board: boardId }),
				},
				// AI diagrams: the server queues the job and the answer comes back as a live event (and can
				// be fetched, in case the live link is down).
				ai: {
					status: () => api("ai.status"),
					generate: (prompt, kind) =>
						api("ai.generate_diagram", { prompt, kind, board: boardId }),
					result: (requestId) => api("ai.result", { request_id: requestId }),
					onResult: (handler) => {
						const socket = getSocket()
						socket?.on("oqiva:ai_result", handler)
						return () => socket?.off("oqiva:ai_result", handler)
					},
				},
				links: {
					searchBoards: async (text) => {
						if (text.trim().length < 2) return []
						const found = await api("search.query", { text })
						return found.boards
							.filter((b) => b.name !== boardId)
							.map((b) => ({ name: b.name, title: b.title }))
					},
					openBoard: (board) => router.push({ name: "board", params: { board } }),
				},
				comments: {
					list: () => api("comment.list_comments", { board: boardId }),
					people: () => api("comment.people", { board: boardId }),
					add: ({ anchor_type, shape_id, x, y, content }) =>
						api("comment.add_comment", {
							board: boardId,
							content,
							anchor_type,
							shape_id,
							x,
							y,
						}),
					reply: (comment, content) => api("comment.reply", { comment, content }),
					edit: (comment, content) => api("comment.edit_comment", { comment, content }),
					remove: (comment) => api("comment.delete_comment", { comment }),
					resolve: (comment, resolved) =>
						api("comment.set_resolved", { comment, resolved: resolved ? 1 : 0 }),
				},
				images: {
					upload: (file) => upload("board.upload_image", { board: boardId }, file),
				},
				thumbnails: {
					save: (blob) => upload("board.save_thumbnail", { board: boardId }, blob),
					// True once the board is known to have no picture yet (a board made from a
					// template, a file or a copy has content but nobody has edited it).
					missing: () => Boolean(board.data.value) && !board.data.value.thumbnail,
				},
				exports: {
					prepare: (format, scope) =>
						api("export.prepare", { board: boardId, format, scope }),
					boardFile: () => api("export.board_file", { board: boardId }),
				},
				versions: {
					list: () => api("version.list_versions", { board: boardId }),
					get: (version_number) =>
						api("version.get_version", { board: boardId, version_number }),
					save: (label) => api("version.save_version", { board: boardId, label }),
					label: (version_number, label) =>
						api("version.label_version", {
							board: boardId,
							version_number,
							label,
						}),
					pin: (version_number, pinned) =>
						api("version.pin_version", {
							board: boardId,
							version_number,
							pinned: pinned ? 1 : 0,
						}),
					beginRestore: (version_number) =>
						api("version.begin_restore", { board: boardId, version_number }),
				},
			},
		}
	} catch (error) {
		return { recovery: error.code === "too_new" ? "too_new" : "corrupt" }
	}
})

const back = computed(() => {
	const data = board.data.value
	const workspace =
		data?.workspace && findWorkspace(data.workspace) ? data.workspace : homeWorkspace()
	return data?.project
		? { name: "project", params: { workspace, project: data.project } }
		: { name: "dashboard", params: { workspace } }
})

// Back returns to wherever the user came from inside the app. The computed route is the
// fallback for a board opened from a link, and for a click before the board has loaded.
function goBack() {
	if (window.history.state?.back) router.back()
	else router.push(back.value)
}

const caps = computed(() => board.data.value?.capabilities || {})
const access = computed(() => {
	if (liveLevel.value !== null) return LEVEL_LABELS[liveLevel.value] || "No access"
	if (caps.value.can_edit) return "Can edit"
	return caps.value.can_comment ? "Can comment" : "View only"
})

async function rename(title) {
	try {
		const updated = await api("board.update_board", { board: boardName.value, title })
		board.data.value = { ...board.data.value, title: updated.title }
	} catch (error) {
		toast.error(messageFor(error))
	}
}

const showShare = ref(false)

// Other people on the board, one avatar each however many tabs they have open.
const peers = ref([])
const people = computed(() => {
	const seen = new Map()
	for (const peer of peers.value)
		if (!seen.has(peer.id || peer.clientId)) seen.set(peer.id || peer.clientId, peer)
	return [...seen.values()]
})
const SHOWN_PEOPLE = 5

// Access announced while the board is open (revoked, lowered) takes over from what loaded.
const liveLevel = ref(null)
const LEVEL_LABELS = { edit: "Can edit", comment: "Can comment", view: "View only" }
const reload = () => window.location.reload()
const failed = computed(() => board.error.value || content.error.value)
</script>

<template>
	<div class="relative isolate h-screen overflow-hidden bg-surface-gray-1">
		<!-- (isolate above: what floats on the board stays under every menu and dialog) -->
		<!-- Two small cards floating over the board, which has the whole screen to itself. -->
		<header
			class="pointer-events-none absolute inset-x-3 top-3 z-20 flex items-start justify-between gap-2"
			data-print="hide"
		>
			<div
				class="pointer-events-auto flex h-12 min-w-0 items-center gap-1 rounded-xl border border-outline-gray-2 bg-surface-white p-1.5 shadow-md"
			>
				<Button
					icon="chevron-left"
					variant="ghost"
					title="Back to workspace"
					@click="goBack"
				/>
				<BoardTitle
					v-if="board.data.value"
					:title="board.data.value.title"
					:editable="Boolean(caps.can_rename)"
					@rename="rename"
				/>
			</div>
			<div
				class="pointer-events-auto flex h-12 shrink-0 items-center gap-1 rounded-xl border border-outline-gray-2 bg-surface-white p-1.5 shadow-md"
			>
				<div
					v-if="people.length"
					class="mx-1 flex items-center -space-x-1.5 max-sm:hidden"
					role="group"
					aria-label="People on this board"
					data-testid="presence"
				>
					<span
						v-for="person in people.slice(0, SHOWN_PEOPLE)"
						:key="person.id || person.clientId"
						class="rounded-full ring-2"
						:style="{ '--tw-ring-color': person.color }"
						:title="person.name"
						data-testid="presence-person"
					>
						<Avatar :label="person.name" :image="person.image" size="md" />
					</span>
					<span
						v-if="people.length > SHOWN_PEOPLE"
						class="pl-3 text-xs text-ink-gray-6"
						:title="
							people
								.slice(SHOWN_PEOPLE)
								.map((p) => p.name)
								.join(', ')
						"
						>+{{ people.length - SHOWN_PEOPLE }}</span
					>
				</div>
				<SaveIndicator
					v-if="prepared?.host"
					class="px-1.5"
					:status="status.status"
					:message="status.message"
					:readonly="access === LEVEL_LABELS.view"
				/>
				<!-- the open board puts Comments, History and Export here -->
				<div id="board-actions" class="flex items-center gap-1" />
				<NotificationBell />
				<Button
					v-if="caps.can_share"
					label="Share"
					icon-left="users"
					variant="solid"
					data-testid="share-button"
					@click="showShare = true"
				/>
				<Badge
					v-if="
						board.data.value && ![LEVEL_LABELS.edit, LEVEL_LABELS.view].includes(access)
					"
					class="max-[430px]:hidden"
					:label="access"
					theme="gray"
				/>
			</div>
		</header>

		<ShareDialog
			v-if="board.data.value && caps.can_share"
			v-model="showShare"
			:board="{ name: boardName, title: board.data.value.title }"
		/>

		<div
			v-if="status.status === 'conflict'"
			class="absolute left-1/2 top-[4.5rem] z-20 flex w-[min(40rem,calc(100%-1.5rem))] -translate-x-1/2 items-center gap-3 rounded-xl border border-outline-amber-2 bg-surface-amber-1 px-4 py-2 text-sm text-ink-gray-8 shadow-md"
			role="alert"
		>
			<FeatherIcon
				name="alert-triangle"
				class="h-4 w-4 shrink-0 text-ink-amber-3"
				aria-hidden="true"
			/>
			<span class="flex-1"
				>This board was changed somewhere else. Saving has stopped so their work is not
				overwritten. Reload to see the latest version.</span
			>
			<Button label="Reload" size="sm" variant="solid" @click="reload" />
		</div>
		<div
			v-else-if="status.status === 'error'"
			class="absolute left-1/2 top-[4.5rem] z-20 flex w-[min(40rem,calc(100%-1.5rem))] -translate-x-1/2 items-center gap-3 rounded-xl border border-outline-red-1 bg-surface-red-1 px-4 py-2 text-sm text-ink-gray-8 shadow-md"
			role="alert"
		>
			<FeatherIcon
				name="alert-circle"
				class="h-4 w-4 shrink-0 text-ink-red-3"
				aria-hidden="true"
			/>
			<span class="flex-1">Your latest changes are not saved yet. {{ status.message }}</span>
		</div>

		<main class="relative h-full">
			<div v-if="failed" class="flex h-full items-center justify-center p-6">
				<ErrorState :error="failed" @retry="() => open(boardName)" />
			</div>
			<BoardEditor
				v-else-if="prepared?.host"
				:key="boardName"
				:host="prepared.host"
				@status="status = $event"
				@peers="peers = $event"
				@access="liveLevel = $event || 'none'"
			/>
			<div v-else-if="prepared?.recovery" class="flex h-full items-center justify-center p-6">
				<div
					class="max-w-md rounded-xl border border-outline-gray-2 bg-surface-white p-8 text-center"
				>
					<FeatherIcon
						name="alert-circle"
						class="mx-auto h-8 w-8 text-ink-gray-4"
						aria-hidden="true"
					/>
					<h2 class="mt-3 text-lg font-semibold text-ink-gray-9">
						{{ RECOVERY[prepared.recovery].title }}
					</h2>
					<p class="mt-2 text-sm text-ink-gray-6">
						{{ RECOVERY[prepared.recovery].text }}
					</p>
					<RecoveryVersions
						v-if="caps.can_edit"
						:board="boardName"
						@restored="open(boardName)"
					/>
					<Button
						class="mt-5"
						variant="subtle"
						label="Back to workspace"
						@click="goBack"
					/>
				</div>
			</div>
			<p
				v-else
				class="flex h-full items-center justify-center text-sm text-ink-gray-5"
				role="status"
			>
				Opening board…
			</p>
		</main>
	</div>
</template>
