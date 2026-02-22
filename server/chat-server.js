const http = require("http");
const crypto = require("crypto");
const { WebSocketServer } = require("ws");

const { ChatDatabase } = require("./db");
const { createLogger } = require("./logger");
const { CLIENT_TYPES, SERVER_TYPES, PROTOCOL_VERSION } = require("./protocol");
const { SlidingWindowRateLimiter } = require("./rate-limit");
const {
  isObject,
  validateHelloNameOrFallback,
  validateName,
  parseAvatarId,
  normalizeRoomName,
  normalizeRoomId,
  validateMessagePayload
} = require("./validation");

class ChatServer {
  constructor(config, deps = {}) {
    this.config = config;
    this.logger = deps.logger || createLogger(config.logLevel);
    this.db = deps.db || new ChatDatabase(config.dbPath).init();
    this.now = deps.now || (() => Date.now());

    this.httpServer = null;
    this.wss = null;
    this.heartbeatTimer = null;
    this.clients = new Map();
    this.clientCounter = 0;
    this.messageCounter = 0;
  }

  start() {
    if (this.httpServer) return Promise.resolve(this.httpServer);

    this.httpServer = http.createServer((req, res) => {
      if (req.method === "GET" && req.url === "/healthz") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end("Not found");
    });

    this.wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 });

    this.httpServer.on("upgrade", (req, socket, head) => {
      if (!this.isUpgradeAllowed(req)) {
        socket.write("HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }
      const url = new URL(req.url || "/", "http://localhost");
      if (url.pathname !== this.config.wsPath) {
        socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
        socket.destroy();
        return;
      }

      this.wss.handleUpgrade(req, socket, head, (ws) => {
        this.wss.emit("connection", ws, req);
      });
    });

    this.wss.on("connection", (ws, req) => this.handleConnection(ws, req));

    this.startHeartbeat();

    return new Promise((resolve, reject) => {
      this.httpServer.once("error", reject);
      this.httpServer.listen(this.config.port, this.config.host, () => {
        this.httpServer.off("error", reject);
        const addr = this.httpServer.address();
        this.logger.info({
          event: "server_started",
          host: this.config.host,
          port: typeof addr === "object" && addr ? addr.port : this.config.port,
          wsPath: this.config.wsPath,
          dbPath: this.config.dbPath
        });
        resolve(this.httpServer);
      });
    });
  }

  async stop() {
    if (this.heartbeatTimer) {
      clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    for (const state of this.clients.values()) {
      try {
        state.ws.close();
      } catch (_) {}
    }
    this.clients.clear();

    if (this.wss) {
      await new Promise((resolve) => this.wss.close(resolve));
      this.wss = null;
    }
    if (this.httpServer) {
      await new Promise((resolve) => this.httpServer.close(resolve));
      this.httpServer = null;
    }
    if (this.db && typeof this.db.close === "function") {
      this.db.close();
    }
  }

  getAddress() {
    return this.httpServer?.address();
  }

  isUpgradeAllowed(req) {
    const origin = req.headers.origin;
    const allowed = this.config.allowedOrigins || [];
    if (!origin || allowed.length === 0 || allowed.includes("*")) return true;
    return allowed.includes(origin);
  }

  getClientIp(req) {
    if (this.config.trustProxy) {
      const forwarded = req.headers["x-forwarded-for"];
      if (typeof forwarded === "string" && forwarded.trim()) {
        return forwarded.split(",")[0].trim();
      }
    }
    return req.socket.remoteAddress || "unknown";
  }

  startHeartbeat() {
    this.heartbeatTimer = setInterval(() => {
      for (const state of this.clients.values()) {
        if (state.isAlive === false) {
          this.logger.info({ event: "heartbeat_terminate", clientId: state.clientId });
          state.ws.terminate();
          continue;
        }
        state.isAlive = false;
        try {
          state.ws.ping();
        } catch (_) {}
      }
    }, this.config.heartbeatIntervalMs);
    this.heartbeatTimer.unref?.();
  }

  handleConnection(ws, req) {
    const clientId = this.nextClientId();
    const ip = this.getClientIp(req);
    const state = {
      ws,
      req,
      clientId,
      ip,
      isAlive: true,
      helloReceived: false,
      sessionId: null,
      profile: { name: `guest${Math.floor(1000 + Math.random() * 9000)}`, avatarId: 0 },
      activeRoomId: null,
      limits: {
        inbound: new SlidingWindowRateLimiter({
          windowMs: this.config.rateLimitWindowMs,
          maxEvents: this.config.rateLimitMaxEvents
        }),
        sendMessage: new SlidingWindowRateLimiter({
          windowMs: this.config.sendRateLimitWindowMs,
          maxEvents: this.config.sendRateLimitMaxEvents
        })
      }
    };

    this.clients.set(clientId, state);
    this.logger.info({ event: "connect", clientId, ip });

    ws.on("pong", () => {
      state.isAlive = true;
    });

    ws.on("message", (raw, isBinary) => {
      if (isBinary) {
        this.sendError(state, "INVALID_PAYLOAD", "Binary messages are not supported.");
        return;
      }
      this.handleRawMessage(state, raw);
    });

    ws.on("close", (code, reason) => {
      this.clients.delete(clientId);
      this.logger.info({
        event: "disconnect",
        clientId,
        ip,
        code,
        reason: String(reason || "")
      });
    });

    ws.on("error", (err) => {
      this.logger.error({ event: "socket_error", clientId, ip, err: err.message });
    });
  }

  handleRawMessage(state, raw) {
    const now = this.now();
    if (!state.limits.inbound.allow(now)) {
      this.sendError(state, "RATE_LIMITED", "Too many requests.", undefined);
      return;
    }

    let message;
    try {
      message = JSON.parse(raw.toString());
    } catch (_) {
      this.sendError(state, "BAD_JSON", "Malformed JSON.");
      return;
    }
    if (!isObject(message) || typeof message.type !== "string") {
      this.sendError(state, "INVALID_PAYLOAD", "Payload must be an object with a type.");
      return;
    }

    switch (message.type) {
      case CLIENT_TYPES.HELLO:
        this.handleHello(state, message);
        break;
      case CLIENT_TYPES.SET_PROFILE:
        this.requireHello(state, () => this.handleSetProfile(state, message));
        break;
      case CLIENT_TYPES.CREATE_ROOM:
        this.requireHello(state, () => this.handleCreateRoom(state, message));
        break;
      case CLIENT_TYPES.JOIN_ROOM:
        this.requireHello(state, () => this.handleJoinRoom(state, message));
        break;
      case CLIENT_TYPES.SEND_MESSAGE:
        this.requireHello(state, () => this.handleSendMessage(state, message));
        break;
      case CLIENT_TYPES.PING:
        this.send(state, { type: SERVER_TYPES.PONG, ts: Number(message.ts) || now });
        break;
      default:
        this.sendError(state, "UNKNOWN_TYPE", `Unknown message type: ${message.type}`, message.type);
        break;
    }
  }

  requireHello(state, fn) {
    if (!state.helloReceived) {
      this.sendError(state, "HELLO_REQUIRED", "Send hello before other requests.");
      return;
    }
    fn();
  }

  handleHello(state, msg) {
    if (state.helloReceived) {
      this.sendError(state, "DUPLICATE_HELLO", "hello has already been sent.", CLIENT_TYPES.HELLO);
      return;
    }
    if (msg.protocol !== PROTOCOL_VERSION) {
      this.sendError(state, "UNSUPPORTED_PROTOCOL", "Unsupported protocol version.", CLIENT_TYPES.HELLO);
      return;
    }

    const profile = isObject(msg.profile) ? msg.profile : {};
    const nameRes = validateHelloNameOrFallback(profile.name, {
      maxNameLength: this.config.maxNameLength
    });
    const avatarRes = parseAvatarId(profile.avatarId);
    state.profile = {
      name: nameRes.value,
      avatarId: avatarRes.ok ? avatarRes.value : 0
    };
    state.sessionId = typeof msg.sessionId === "string" ? msg.sessionId.slice(0, 128) : null;
    state.helloReceived = true;

    const rooms = this.db.listRooms();
    let activeRoomId = null;
    let joinedPayload = null;

    if (typeof msg.resumeRoomId === "string") {
      const roomIdRes = normalizeRoomId(msg.resumeRoomId);
      if (roomIdRes.ok) {
        const room = this.db.getRoom(roomIdRes.value);
        if (room) {
          state.activeRoomId = room.id;
          activeRoomId = room.id;
          joinedPayload = this.buildJoinedRoomPayload(room.id);
        }
      }
    }

    this.send(state, {
      type: SERVER_TYPES.WELCOME,
      protocol: PROTOCOL_VERSION,
      self: {
        clientId: state.clientId,
        name: state.profile.name,
        avatarId: state.profile.avatarId
      },
      ...(activeRoomId ? { activeRoomId } : {}),
      rooms
    });

    if (joinedPayload) {
      this.send(state, joinedPayload);
    }

    this.logger.info({
      event: "hello",
      clientId: state.clientId,
      sessionId: state.sessionId,
      activeRoomId: state.activeRoomId
    });
  }

  handleSetProfile(state, msg) {
    const nameRes = validateName(msg.name, { maxNameLength: this.config.maxNameLength });
    if (!nameRes.ok) {
      this.sendError(state, nameRes.code, nameRes.message, CLIENT_TYPES.SET_PROFILE);
      return;
    }
    const avatarRes = parseAvatarId(msg.avatarId);
    if (!avatarRes.ok) {
      this.sendError(state, avatarRes.code, avatarRes.message, CLIENT_TYPES.SET_PROFILE);
      return;
    }

    state.profile = { name: nameRes.value, avatarId: avatarRes.value };
    this.send(state, {
      type: SERVER_TYPES.PROFILE_ACK,
      self: {
        clientId: state.clientId,
        name: state.profile.name,
        avatarId: state.profile.avatarId
      }
    });
  }

  handleCreateRoom(state, msg) {
    const roomRes = normalizeRoomName(msg.name, { maxRoomNameLength: this.config.maxRoomNameLength });
    if (!roomRes.ok) {
      this.sendError(state, roomRes.code, roomRes.message, CLIENT_TYPES.CREATE_ROOM);
      return;
    }
    const room = this.db.createOrGetRoom({
      ...roomRes.value,
      now: this.now()
    });
    this.logger.info({ event: "create_room", clientId: state.clientId, roomId: room.id });
    this.broadcastRoomList();
  }

  handleJoinRoom(state, msg) {
    const roomIdRes = normalizeRoomId(msg.roomId);
    if (!roomIdRes.ok) {
      this.sendError(state, roomIdRes.code, roomIdRes.message, CLIENT_TYPES.JOIN_ROOM);
      return;
    }
    const room = this.db.getRoom(roomIdRes.value);
    if (!room) {
      this.sendError(state, "ROOM_NOT_FOUND", "Room does not exist.", CLIENT_TYPES.JOIN_ROOM);
      return;
    }

    state.activeRoomId = room.id;
    this.send(state, this.buildJoinedRoomPayload(room.id));
  }

  buildJoinedRoomPayload(roomId) {
    const room = this.db.getRoom(roomId);
    const messages = this.db.getRecentMessages(roomId, this.config.historyLimit);
    return {
      type: SERVER_TYPES.JOINED_ROOM,
      room: {
        id: room.id,
        name: room.name,
        createdAt: room.createdAt
      },
      messages
    };
  }

  handleSendMessage(state, msg) {
    if (typeof msg.roomId !== "string") {
      this.sendError(state, "INVALID_ROOM_ID", "roomId is required.", CLIENT_TYPES.SEND_MESSAGE);
      return;
    }
    const roomIdRes = normalizeRoomId(msg.roomId);
    if (!roomIdRes.ok) {
      this.sendError(state, roomIdRes.code, roomIdRes.message, CLIENT_TYPES.SEND_MESSAGE);
      return;
    }
    if (!state.activeRoomId || roomIdRes.value !== state.activeRoomId) {
      this.sendError(
        state,
        "ROOM_MISMATCH",
        "You may only send messages to your currently joined room.",
        CLIENT_TYPES.SEND_MESSAGE
      );
      return;
    }
    if (!state.limits.sendMessage.allow(this.now())) {
      this.sendError(state, "RATE_LIMITED", "You are sending messages too quickly.", CLIENT_TYPES.SEND_MESSAGE);
      return;
    }

    const room = this.db.getRoom(state.activeRoomId);
    if (!room) {
      state.activeRoomId = null;
      this.sendError(state, "ROOM_NOT_FOUND", "Room does not exist.", CLIENT_TYPES.SEND_MESSAGE);
      return;
    }

    const messageRes = validateMessagePayload(msg.message, {
      maxMessageLength: this.config.maxMessageLength
    });
    if (!messageRes.ok) {
      this.sendError(state, messageRes.code, messageRes.message, CLIENT_TYPES.SEND_MESSAGE);
      return;
    }

    const message = {
      id: this.nextMessageId(),
      ts: this.now(),
      authorId: state.clientId,
      name: state.profile.name,
      avatarId: state.profile.avatarId,
      type: messageRes.value.type,
      text: messageRes.value.text
    };

    this.db.insertMessage({
      id: message.id,
      room_id: state.activeRoomId,
      ts: message.ts,
      author_id: message.authorId,
      name: message.name,
      avatar_id: message.avatarId,
      type: message.type,
      text: message.text
    });

    this.broadcastToRoom(state.activeRoomId, {
      type: SERVER_TYPES.MESSAGE,
      roomId: state.activeRoomId,
      message
    });
    this.broadcastRoomList();
  }

  broadcastToRoom(roomId, payload) {
    for (const state of this.clients.values()) {
      if (state.activeRoomId === roomId) {
        this.send(state, payload);
      }
    }
  }

  broadcastRoomList() {
    const payload = {
      type: SERVER_TYPES.ROOM_LIST,
      rooms: this.db.listRooms()
    };
    for (const state of this.clients.values()) {
      if (state.helloReceived) {
        this.send(state, payload);
      }
    }
  }

  send(state, payload) {
    if (state.ws.readyState !== 1) return;
    try {
      state.ws.send(JSON.stringify(payload));
    } catch (err) {
      this.logger.error({
        event: "send_error",
        clientId: state.clientId,
        err: err.message
      });
    }
  }

  sendError(state, code, message, requestType) {
    this.send(state, {
      type: SERVER_TYPES.ERROR,
      code,
      message,
      ...(requestType ? { requestType } : {})
    });
    this.logger.warn({
      event: "protocol_error",
      clientId: state.clientId,
      code,
      requestType
    });
  }

  nextClientId() {
    this.clientCounter += 1;
    return `conn_${this.clientCounter.toString(36)}`;
  }

  nextMessageId() {
    this.messageCounter += 1;
    const rand = crypto.randomBytes(4).toString("hex");
    return `msg_${this.now().toString(36)}_${this.messageCounter.toString(36)}_${rand}`;
  }
}

module.exports = { ChatServer };
