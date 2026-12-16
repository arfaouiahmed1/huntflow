import type { NotificationItem } from "@/types";
import { getDb } from "./connection";

export const notificationsRepo = {
  list(limit = 50): NotificationItem[] {
    const db = getDb();
    const rows = db
      .prepare(`SELECT * FROM notifications ORDER BY created_at DESC LIMIT ?`)
      .all(limit) as Record<string, unknown>[];

    return rows.map((r) => ({
      id: String(r.id),
      title: String(r.title),
      message: String(r.message),
      kind: (r.kind || "info") as NotificationItem["kind"],
      link: r.link ? String(r.link) : undefined,
      read: Boolean(r.read),
      createdAt: String(r.created_at),
    }));
  },

  add(item: { title: string; message: string; kind?: NotificationItem["kind"]; link?: string }): NotificationItem {
    const db = getDb();
    const id = `notif_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const kind = item.kind || "info";
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO notifications (id, title, message, kind, link, read, created_at)
       VALUES (?, ?, ?, ?, ?, 0, ?)`
    ).run(id, item.title, item.message, kind, item.link ?? null, now);

    return {
      id,
      title: item.title,
      message: item.message,
      kind,
      link: item.link,
      read: false,
      createdAt: now,
    };
  },

  markRead(id: string) {
    const db = getDb();
    db.prepare(`UPDATE notifications SET read = 1 WHERE id = ?`).run(id);
  },

  markAllRead() {
    const db = getDb();
    db.prepare(`UPDATE notifications SET read = 1 WHERE read = 0`).run();
  },

  delete(id: string) {
    const db = getDb();
    db.prepare(`DELETE FROM notifications WHERE id = ?`).run(id);
  },

  clear() {
    const db = getDb();
    db.prepare(`DELETE FROM notifications`).run();
  },
};
