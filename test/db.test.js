const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const { ChatDatabase } = require("../server/db");

test("db persists rooms and returns last 500 messages oldest-to-newest", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rg-chat-db-"));
  const dbPath = path.join(dir, "chat.sqlite");
  const db = new ChatDatabase(dbPath).init();

  try {
    const room = db.createOrGetRoom({ id: "lobby", name: "lobby", now: 1000 });
    assert.equal(room.id, "lobby");

    for (let i = 0; i < 550; i += 1) {
      db.insertMessage({
        id: `msg_${i}`,
        room_id: "lobby",
        ts: 2000 + i,
        author_id: "conn_1",
        name: "guest1",
        avatar_id: 1,
        type: "message",
        text: `m${i}`
      });
    }

    const updatedRoom = db.getRoom("lobby");
    assert.equal(updatedRoom.messageCount, 550);
    assert.equal(updatedRoom.lastMessageTs, 2549);

    const messages = db.getRecentMessages("lobby", 500);
    assert.equal(messages.length, 500);
    assert.equal(messages[0].id, "msg_50");
    assert.equal(messages[499].id, "msg_549");
  } finally {
    db.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
