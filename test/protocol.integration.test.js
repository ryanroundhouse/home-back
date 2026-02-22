const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");

const WebSocket = require("ws");

const { ChatServer } = require("../server/chat-server");

function waitForMessage(ws, expectedType, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`Timed out waiting for message type ${expectedType}`));
    }, timeoutMs);

    const onMessage = (raw) => {
      const msg = JSON.parse(raw.toString());
      if (msg.type === expectedType) {
        cleanup();
        resolve(msg);
      }
    };

    const onClose = () => {
      cleanup();
      reject(new Error("Socket closed before expected message"));
    };

    function cleanup() {
      clearTimeout(timer);
      ws.off("message", onMessage);
      ws.off("close", onClose);
    }

    ws.on("message", onMessage);
    ws.on("close", onClose);
  });
}

test("protocol flow: hello/create/join/send/profile and persistence on reconnect", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "rg-chat-int-"));
  const dbPath = path.join(dir, "chat.sqlite");
  const server = new ChatServer({
    host: "127.0.0.1",
    port: 0,
    wsPath: "/",
    dbPath,
    logLevel: "silent",
    allowedOrigins: [],
    maxNameLength: 24,
    maxRoomNameLength: 40,
    maxMessageLength: 400,
    historyLimit: 500,
    heartbeatIntervalMs: 30000,
    rateLimitWindowMs: 10000,
    rateLimitMaxEvents: 100,
    sendRateLimitWindowMs: 5000,
    sendRateLimitMaxEvents: 100,
    trustProxy: false
  }, {
    logger: {
      info() {},
      warn() {},
      error() {}
    }
  });

  try {
    await server.start();
    const addr = server.getAddress();
    const port = typeof addr === "object" && addr ? addr.port : 0;

    const ws1 = new WebSocket(`ws://127.0.0.1:${port}/`);
    await once(ws1, "open");

    ws1.send(JSON.stringify({
      type: "hello",
      protocol: "rg-chat-v1",
      sessionId: "sess-1",
      profile: { name: "bad name", avatarId: 12 }
    }));

    const welcome = await waitForMessage(ws1, "welcome");
    assert.equal(welcome.protocol, "rg-chat-v1");
    assert.match(welcome.self.clientId, /^conn_/);
    assert.match(welcome.self.name, /^guest\d{4}$/);
    assert.equal(welcome.self.avatarId, 12);
    assert.deepEqual(welcome.rooms, []);

    ws1.send(JSON.stringify({ type: "create_room", name: "Lobby" }));
    const roomList = await waitForMessage(ws1, "room_list");
    assert.equal(roomList.rooms.length, 1);
    assert.equal(roomList.rooms[0].id, "lobby");

    ws1.send(JSON.stringify({ type: "join_room", roomId: "lobby" }));
    const joined = await waitForMessage(ws1, "joined_room");
    assert.equal(joined.room.id, "lobby");
    assert.deepEqual(joined.messages, []);

    ws1.send(JSON.stringify({ type: "set_profile", name: "guest123", avatarId: 77 }));
    const profileAck = await waitForMessage(ws1, "profile_ack");
    assert.equal(profileAck.self.name, "guest123");
    assert.equal(profileAck.self.avatarId, 77);

    ws1.send(JSON.stringify({
      type: "send_message",
      roomId: "lobby",
      message: { type: "message", text: "hello world" }
    }));
    const liveMsg = await waitForMessage(ws1, "message");
    assert.equal(liveMsg.roomId, "lobby");
    assert.equal(liveMsg.message.text, "hello world");
    assert.equal(liveMsg.message.name, "guest123");
    assert.equal(liveMsg.message.avatarId, 77);

    ws1.close();
    await once(ws1, "close");

    const ws2 = new WebSocket(`ws://127.0.0.1:${port}/`);
    await once(ws2, "open");
    ws2.send(JSON.stringify({
      type: "hello",
      protocol: "rg-chat-v1",
      sessionId: "sess-2",
      profile: { name: "guest2", avatarId: 1 },
      resumeRoomId: "lobby"
    }));
    const welcome2 = await waitForMessage(ws2, "welcome");
    assert.equal(welcome2.activeRoomId, "lobby");
    const joined2 = await waitForMessage(ws2, "joined_room");
    assert.equal(joined2.messages.length, 1);
    assert.equal(joined2.messages[0].text, "hello world");
    ws2.close();
    await once(ws2, "close");
  } finally {
    await server.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
