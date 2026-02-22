const fs = require("fs");
const path = require("path");
const Database = require("better-sqlite3");

class ChatDatabase {
  constructor(dbPath) {
    this.dbPath = dbPath;
    this.db = null;
    this.stmts = {};
  }

  init() {
    if (this.dbPath !== ":memory:") {
      fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });
    }
    this.db = new Database(this.dbPath);
    this.db.pragma("journal_mode = WAL");
    this.db.pragma("foreign_keys = ON");
    this.migrate();
    this.prepareStatements();
    return this;
  }

  migrate() {
    const version = this.db.pragma("user_version", { simple: true });
    if (version < 1) {
      this.db.exec(`
        CREATE TABLE IF NOT EXISTS rooms (
          id TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          created_at INTEGER NOT NULL,
          last_message_ts INTEGER NULL,
          message_count INTEGER NOT NULL DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS messages (
          id TEXT PRIMARY KEY,
          room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
          ts INTEGER NOT NULL,
          author_id TEXT NOT NULL,
          name TEXT NOT NULL,
          avatar_id INTEGER NOT NULL,
          type TEXT NOT NULL CHECK(type IN ('message','emote')),
          text TEXT NOT NULL
        );

        CREATE INDEX IF NOT EXISTS idx_messages_room_ts ON messages(room_id, ts);
        CREATE INDEX IF NOT EXISTS idx_rooms_last_message_ts ON rooms(last_message_ts);
      `);
      this.db.pragma("user_version = 1");
    }
  }

  prepareStatements() {
    this.stmts.listRooms = this.db.prepare(`
      SELECT id, name, created_at, last_message_ts, message_count
      FROM rooms
      ORDER BY COALESCE(last_message_ts, created_at) DESC, id ASC
    `);
    this.stmts.getRoom = this.db.prepare(`
      SELECT id, name, created_at, last_message_ts, message_count
      FROM rooms
      WHERE id = ?
    `);
    this.stmts.insertRoom = this.db.prepare(`
      INSERT INTO rooms (id, name, created_at, last_message_ts, message_count)
      VALUES (?, ?, ?, NULL, 0)
      ON CONFLICT(id) DO NOTHING
    `);
    this.stmts.recentMessages = this.db.prepare(`
      SELECT id, ts, author_id, name, avatar_id, type, text
      FROM messages
      WHERE room_id = ?
      ORDER BY ts DESC, rowid DESC
      LIMIT ?
    `);
    this.stmts.insertMessage = this.db.prepare(`
      INSERT INTO messages (id, room_id, ts, author_id, name, avatar_id, type, text)
      VALUES (@id, @room_id, @ts, @author_id, @name, @avatar_id, @type, @text)
    `);
    this.stmts.touchRoomOnMessage = this.db.prepare(`
      UPDATE rooms
      SET message_count = message_count + 1,
          last_message_ts = ?
      WHERE id = ?
    `);
    this.stmts.countMessages = this.db.prepare(`
      SELECT COUNT(*) AS count FROM messages WHERE room_id = ?
    `);
    this.insertMessageTx = this.db.transaction((record) => {
      this.stmts.insertMessage.run(record);
      this.stmts.touchRoomOnMessage.run(record.ts, record.room_id);
    });
  }

  mapRoom(row) {
    if (!row) return null;
    return {
      id: row.id,
      name: row.name,
      createdAt: row.created_at,
      messageCount: row.message_count,
      lastMessageTs: row.last_message_ts ?? null
    };
  }

  mapMessage(row) {
    return {
      id: row.id,
      ts: row.ts,
      authorId: row.author_id,
      name: row.name,
      avatarId: row.avatar_id,
      type: row.type,
      text: row.text
    };
  }

  listRooms() {
    return this.stmts.listRooms.all().map((r) => this.mapRoom(r));
  }

  getRoom(roomId) {
    return this.mapRoom(this.stmts.getRoom.get(roomId));
  }

  createOrGetRoom({ id, name, now = Date.now() }) {
    this.stmts.insertRoom.run(id, name, now);
    return this.getRoom(id);
  }

  getRecentMessages(roomId, limit = 500) {
    const rows = this.stmts.recentMessages.all(roomId, limit);
    rows.reverse();
    return rows.map((r) => this.mapMessage(r));
  }

  insertMessage(messageRecord) {
    this.insertMessageTx(messageRecord);
  }

  close() {
    if (this.db) {
      this.db.close();
      this.db = null;
    }
  }
}

module.exports = { ChatDatabase };
