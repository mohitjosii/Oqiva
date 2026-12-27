import { beforeEach, describe, expect, it, vi } from "vitest"

const api = vi.fn()
vi.mock("@/data/api", () => ({ api: (...args) => api(...args) }))
vi.mock("@/data/socket", () => ({ getSocket: () => null }))
const { loadNotifications, markAllRead, notifications, refreshUnread } =
	await import("./notifications")

// An answer the test sends when it chooses to.
function later() {
	let send
	const promise = new Promise((resolve) => (send = resolve))
	return { promise, send }
}

describe("marking everything read", () => {
	beforeEach(() => {
		api.mockReset()
		Object.assign(notifications, { items: [], unread: 2, hasMore: false, error: null })
	})

	it("is not undone by a list or a count that was asked for earlier", async () => {
		const list = later()
		const count = later()
		api.mockImplementation((method) => {
			if (method === "notification.list_notifications") return list.promise
			if (method === "notification.unread_count") return count.promise
			return Promise.resolve({ unread: 0 })
		})
		const pending = [loadNotifications(), refreshUnread()]
		await markAllRead()
		list.send({ items: [{ name: "n1", read: false }], unread: 2, has_more: false })
		count.send({ unread: 2 })
		await Promise.all(pending)
		expect(notifications.unread).toBe(0)
		expect(notifications.items).toEqual([{ name: "n1", read: true }])
	})

	it("still counts what arrives afterwards", async () => {
		api.mockResolvedValue({ unread: 1 })
		await markAllRead()
		await refreshUnread()
		expect(notifications.unread).toBe(1)
	})
})
