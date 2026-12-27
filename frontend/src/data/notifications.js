import { reactive } from "vue"
import { api } from "@/data/api"
import { getSocket } from "@/data/socket"
import { toApiError } from "@/utils/errors"

// The person's Oqiva notifications. The count is kept current by the live link (Frappe tells the
// page when a new one is written), so nothing polls.
export const notifications = reactive({
	items: [],
	unread: 0,
	hasMore: false,
	loading: false,
	error: null, // set when the list could not be loaded, so the page does not claim it is empty
})

const PAGE = 20

// Goes up when everything is marked read. An answer that was asked for before that is out of date
// by the time it arrives, and must not bring the old count back.
let marks = 0

export async function loadNotifications({ more = false } = {}) {
	notifications.loading = true
	notifications.error = null
	const asked = marks
	try {
		const start = more ? notifications.items.length : 0
		const page = await api("notification.list_notifications", { limit: PAGE, start })
		if (asked !== marks) {
			page.items.forEach((item) => (item.read = true))
			page.unread = 0
		}
		notifications.items = more ? [...notifications.items, ...page.items] : page.items
		notifications.hasMore = page.has_more
		notifications.unread = page.unread
	} catch (caught) {
		notifications.error = toApiError(caught)
	} finally {
		notifications.loading = false
	}
}

export async function refreshUnread() {
	try {
		const asked = marks
		const { unread } = await api("notification.unread_count")
		if (asked === marks) notifications.unread = unread
	} catch {
		// the count stays as it was
	}
}

export async function markRead(item) {
	if (item.read) return
	item.read = true
	notifications.unread = Math.max(0, notifications.unread - 1)
	try {
		notifications.unread = (await api("notification.mark_read", { name: item.name })).unread
	} catch {
		item.read = false
		await refreshUnread()
	}
}

export async function markAllRead() {
	marks++
	notifications.items.forEach((item) => (item.read = true))
	notifications.unread = 0
	try {
		await api("notification.mark_all_read")
		marks++ // anything asked for while that was on its way is out of date too
	} catch {
		await loadNotifications()
	}
}

let started = false
// Starts listening for new notifications (once per page).
export function startNotifications() {
	if (started) return
	started = true
	refreshUnread()
	const socket = getSocket()
	let timer = null
	socket?.on("notification", () => {
		clearTimeout(timer)
		timer = setTimeout(() => {
			refreshUnread()
			if (notifications.items.length) loadNotifications()
		}, 300)
	})
}
