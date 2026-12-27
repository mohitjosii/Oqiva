<script setup>
// The comments of a board: new comment, open and resolved threads, replies, edit, delete.
import { Avatar, Button, confirmDialog } from "frappe-ui"
import { computed, nextTick, ref, watch } from "vue"
import { centerOn } from "../interaction/view"
import { mentionParts, pinPosition, threadCounts, timeAgo, visibleThreads } from "../comments/model"
import CommentComposer from "./CommentComposer.vue"
import ToolButton from "./ToolButton.vue"

const props = defineProps({
	store: { type: Object, required: true },
	comments: { type: Object, required: true }, // createComments()
})

const state = computed(() => props.store.state)
const filter = ref("open")
const counts = computed(() => threadCounts(state.value.comments))
const shown = computed(() => visibleThreads(state.value.comments, filter.value))
const byId = computed(() => new Map(props.store.objects.value.map((o) => [o.id, o])))
const canComment = computed(() => state.value.canComment)

const draftText = computed({
	get: () => state.value.commentText,
	set: (value) => (state.value.commentText = value),
})
const draftBox = ref(null)
const replyingTo = ref(null)
const replyText = ref("")
const editing = ref(null)
const editText = ref("")

// The comments and the history share the right edge: opening one puts the other away.
watch(
	() => state.value.commentsOpen,
	(open) => {
		if (open) state.value.versionsOpen = false
	},
)

// A draft started from the board opens the panel on the right tab.
watch(
	() => state.value.commentDraft,
	(draft) => {
		if (!draft) return
		filter.value = "open"
		nextTick(() => draftBox.value?.focus()) // also when the box was already there
	},
)
watch(
	() => state.value.openThread,
	async (name) => {
		if (!name) return
		const thread = state.value.comments.find((t) => t.name === name)
		if (thread) filter.value = thread.resolved ? "resolved" : "open"
		await nextTick()
		document.querySelector(`[data-thread="${name}"]`)?.scrollIntoView({ block: "nearest" })
	},
)

const mentionText = (content) => mentionParts(content)
const who = (draft) => (draft.anchor_type === "shape" ? "this shape" : "this place")

const send = () => props.comments.add(draftText.value)
function cancelDraft() {
	draftText.value = ""
	state.value.commentDraft = null
}
function startReply(thread) {
	replyText.value = "" // not what was half written under another comment
	replyingTo.value = thread.name
}
// There is no undo for this one, so it asks first.
function remove(comment, thread) {
	const replies = comment === thread ? thread.replies.length : 0
	confirmDialog({
		title: "Delete this comment?",
		message: replies ? "Its replies are deleted with it." : "This cannot be undone.",
		onConfirm: ({ hideDialog }) => {
			hideDialog()
			props.comments.remove(comment)
		},
	})
}
async function sendReply(thread) {
	if (await props.comments.reply(thread, replyText.value)) {
		replyText.value = ""
		replyingTo.value = null
	}
}
function startEdit(comment) {
	editing.value = comment.name
	editText.value = comment.content
}
async function saveEdit(comment) {
	if (await props.comments.edit(comment, editText.value)) editing.value = null
}
function show(thread) {
	state.value.openThread = thread.name
	const spot = pinPosition(thread, byId.value)
	if (spot) centerOn(props.store, spot)
}
// Arms the comment tool; the next click on a shape or a place on the board starts the comment.
function arm() {
	if (window.innerWidth < 640) close() // on a phone the panel lies over the board
	props.store.state.tool = "comment"
}
const close = () => (state.value.commentsOpen = false)
const toggle = () => (state.value.commentsOpen = !state.value.commentsOpen)
watch(
	() => state.value.versionsOpen,
	(open) => {
		if (open) close()
	},
)
</script>

<template>
	<div data-print="hide" @pointerdown.stop @dblclick.stop @wheel.stop @contextmenu.stop>
		<Teleport to="#board-actions">
			<span class="relative inline-flex">
				<ToolButton
					icon="message-square"
					title="Comments (C to add one)"
					:active="state.commentsOpen"
					:aria-expanded="state.commentsOpen"
					data-testid="comments-toggle"
					@click="toggle"
				/>
				<span
					v-if="counts.open"
					class="pointer-events-none absolute -right-1 -top-1 rounded-full bg-blue-600 px-1 text-[10px] font-semibold leading-4 text-white ring-2 ring-white"
					data-testid="comments-count"
					>{{ counts.open }}</span
				>
			</span>
		</Teleport>

		<aside
			v-if="state.commentsOpen"
			class="absolute bottom-32 right-3 top-[4.5rem] lg:bottom-20 z-10 flex w-80 flex-col overflow-hidden rounded-xl border border-outline-gray-2 bg-surface-white shadow-lg"
			aria-label="Comments"
			data-testid="comment-panel"
		>
			<header class="flex items-center gap-1 border-b border-outline-gray-2 px-3 py-2">
				<div class="flex flex-1 gap-1" role="tablist">
					<button
						v-for="tab in ['open', 'resolved']"
						:key="tab"
						type="button"
						role="tab"
						:aria-selected="filter === tab"
						class="rounded px-2 py-1 text-sm capitalize"
						:class="
							filter === tab
								? 'bg-surface-gray-3 text-ink-gray-9'
								: 'text-ink-gray-6 hover:bg-surface-gray-2'
						"
						:data-testid="`comments-tab-${tab}`"
						@click="filter = tab"
					>
						{{ tab }} ({{ counts[tab] }})
					</button>
				</div>
				<Button icon="x" variant="ghost" size="sm" title="Close comments" @click="close" />
			</header>

			<div class="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
				<section
					v-if="state.commentDraft"
					class="rounded-lg border border-blue-300 bg-blue-50/40 p-2"
					data-testid="comment-draft"
				>
					<p class="mb-1 text-xs text-ink-gray-6">
						New comment on {{ who(state.commentDraft) }}
					</p>
					<CommentComposer
						ref="draftBox"
						v-model="draftText"
						label="New comment"
						autofocus
						:load-people="comments.people"
						:send="send"
						@cancel="cancelDraft"
					/>
				</section>

				<div
					v-if="!shown.length && !state.commentDraft"
					class="py-6 text-center text-sm text-ink-gray-5"
					data-testid="comments-empty"
				>
					<p>
						{{
							filter === "open"
								? canComment
									? "No open comments yet."
									: "No open comments."
								: "Nothing resolved yet."
						}}
					</p>
					<Button
						v-if="filter === 'open' && canComment"
						class="mt-3"
						variant="subtle"
						icon-left="message-square"
						label="Add a comment"
						data-testid="comment-arm"
						@click="arm"
					/>
				</div>

				<article
					v-for="thread in shown"
					:key="thread.name"
					class="rounded-lg border p-2"
					:class="
						state.openThread === thread.name
							? 'border-blue-400 bg-blue-50/30'
							: 'border-outline-gray-2'
					"
					:data-thread="thread.name"
					data-testid="comment-thread"
				>
					<div
						v-for="(comment, index) in [thread, ...thread.replies]"
						:key="comment.name"
						:class="index ? 'mt-2 border-t border-outline-gray-1 pt-2' : ''"
					>
						<div class="flex items-center gap-2">
							<Avatar
								:label="comment.author.full_name"
								:image="comment.author.user_image"
								size="sm"
							/>
							<span
								class="min-w-0 flex-1 truncate text-sm font-medium text-ink-gray-9"
								>{{ comment.author.full_name }}</span
							>
							<span class="text-xs text-ink-gray-5"
								>{{ timeAgo(comment.creation)
								}}<template v-if="comment.edited"> · edited</template></span
							>
						</div>
						<template v-if="editing === comment.name">
							<CommentComposer
								v-model="editText"
								label="Edit comment"
								submit-label="Save"
								:load-people="comments.people"
								class="mt-1"
								autofocus
								:send="() => saveEdit(comment)"
								@cancel="editing = null"
							/>
						</template>
						<p
							v-else
							class="mt-1 whitespace-pre-wrap break-words text-sm text-ink-gray-8"
							data-testid="comment-text"
						>
							<template v-for="(part, i) in mentionText(comment.content)" :key="i"
								><strong v-if="part.mention" class="font-semibold text-blue-700">{{
									part.text
								}}</strong
								><template v-else>{{ part.text }}</template></template
							>
						</p>
						<div
							v-if="
								editing !== comment.name && (comment.can_edit || comment.can_delete)
							"
							class="mt-1 flex gap-2 text-xs text-ink-gray-5"
						>
							<button
								v-if="comment.can_edit"
								type="button"
								class="hover:text-ink-gray-9"
								@click="startEdit(comment)"
							>
								Edit
							</button>
							<button
								v-if="comment.can_delete"
								type="button"
								class="hover:text-ink-gray-9"
								data-testid="comment-delete"
								@click="remove(comment, thread)"
							>
								Delete
							</button>
						</div>
					</div>

					<p
						v-if="thread.object_missing"
						class="mt-2 rounded bg-surface-amber-1 px-2 py-1 text-xs text-ink-gray-7"
						data-testid="comment-missing"
					>
						The shape this is about is no longer on the board.
					</p>
					<div class="mt-2 flex items-center gap-2 text-xs">
						<button
							v-if="!thread.object_missing"
							type="button"
							class="text-blue-700 hover:underline"
							@click="show(thread)"
						>
							Show on board
						</button>
						<span class="flex-1" />
						<button
							v-if="canComment"
							type="button"
							class="text-ink-gray-6 hover:text-ink-gray-9"
							data-testid="comment-resolve"
							@click="comments.resolve(thread, !thread.resolved)"
						>
							{{ thread.resolved ? "Reopen" : "Resolve" }}
						</button>
						<button
							v-if="canComment && replyingTo !== thread.name"
							type="button"
							class="text-ink-gray-6 hover:text-ink-gray-9"
							data-testid="comment-reply"
							@click="startReply(thread)"
						>
							Reply
						</button>
					</div>
					<CommentComposer
						v-if="replyingTo === thread.name"
						v-model="replyText"
						label="Reply"
						submit-label="Reply"
						placeholder="Reply…"
						autofocus
						:load-people="comments.people"
						class="mt-2"
						:send="() => sendReply(thread)"
						@cancel="replyingTo = null"
					/>
				</article>
			</div>
		</aside>
	</div>
</template>
