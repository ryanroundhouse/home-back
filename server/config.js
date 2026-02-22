const path = require("path");

function parseBoolean(value, fallback = false) {
  if (value == null || value === "") return fallback;
  return ["1", "true", "yes", "on"].includes(String(value).toLowerCase());
}

function parseNumber(value, fallback) {
  if (value == null || value === "") return fallback;
  const n = Number(value);
  return Number.isFinite(n) ? n : fallback;
}

function parseAllowedOrigins(value) {
  if (!value || !String(value).trim()) return [];
  if (String(value).trim() === "*") return ["*"];
  return String(value)
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

function loadConfig(env = process.env) {
  const historyLimit = Math.min(500, Math.max(1, parseNumber(env.HISTORY_LIMIT, 500)));
  return {
    host: env.HOST || "0.0.0.0",
    port: parseNumber(env.PORT, 8080),
    wsPath: env.WS_PATH || "/",
    dbPath: env.DB_PATH ? path.resolve(env.DB_PATH) : path.resolve("./data/chat.sqlite"),
    logLevel: env.LOG_LEVEL || "info",
    allowedOrigins: parseAllowedOrigins(env.ALLOWED_ORIGINS),
    maxNameLength: parseNumber(env.MAX_NAME_LENGTH, 24),
    maxRoomNameLength: parseNumber(env.MAX_ROOM_NAME_LENGTH, 40),
    maxMessageLength: parseNumber(env.MAX_MESSAGE_LENGTH, 400),
    historyLimit,
    heartbeatIntervalMs: parseNumber(env.HEARTBEAT_INTERVAL_MS, 30000),
    rateLimitWindowMs: parseNumber(env.RATE_LIMIT_WINDOW_MS, 10000),
    rateLimitMaxEvents: parseNumber(env.RATE_LIMIT_MAX_EVENTS, 40),
    sendRateLimitWindowMs: parseNumber(env.SEND_RATE_LIMIT_WINDOW_MS, 5000),
    sendRateLimitMaxEvents: parseNumber(env.SEND_RATE_LIMIT_MAX_EVENTS, 8),
    trustProxy: parseBoolean(env.TRUST_PROXY, false)
  };
}

module.exports = { loadConfig };
