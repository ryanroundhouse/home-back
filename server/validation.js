const DEFAULTS = {
  maxNameLength: 24,
  maxRoomNameLength: 40,
  maxMessageLength: 400
};

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function normalizeWhitespaceTrim(value) {
  return String(value ?? "").trim();
}

function generateGuestName() {
  return `guest${Math.floor(1000 + Math.random() * 9000)}`;
}

function validateName(name, opts = {}) {
  const maxLen = opts.maxNameLength ?? DEFAULTS.maxNameLength;
  const trimmed = normalizeWhitespaceTrim(name);
  if (!trimmed) {
    return { ok: false, code: "INVALID_NAME", message: "Name is required." };
  }
  if (trimmed.length > maxLen) {
    return {
      ok: false,
      code: "INVALID_NAME",
      message: `Name must be ${maxLen} characters or fewer.`
    };
  }
  if (/\s/.test(trimmed)) {
    return {
      ok: false,
      code: "INVALID_NAME",
      message: "Names cannot contain spaces."
    };
  }
  return { ok: true, value: trimmed };
}

function validateHelloNameOrFallback(name, opts = {}) {
  const result = validateName(name, opts);
  if (result.ok) return result;
  return { ok: true, value: generateGuestName(), fallback: true };
}

function parseAvatarId(value) {
  if (!Number.isInteger(value)) {
    return { ok: false, code: "INVALID_AVATAR_ID", message: "avatarId must be an integer." };
  }
  if (value < 0 || value > 2147483647) {
    return { ok: false, code: "INVALID_AVATAR_ID", message: "avatarId is out of range." };
  }
  return { ok: true, value };
}

function normalizeRoomName(name, opts = {}) {
  const maxLen = opts.maxRoomNameLength ?? DEFAULTS.maxRoomNameLength;
  const displayName = normalizeWhitespaceTrim(name);
  if (!displayName) {
    return { ok: false, code: "INVALID_ROOM_NAME", message: "Room name is required." };
  }
  if (displayName.length > maxLen) {
    return {
      ok: false,
      code: "INVALID_ROOM_NAME",
      message: `Room name must be ${maxLen} characters or fewer.`
    };
  }

  const roomId = displayName
    .toLowerCase()
    .replace(/['"]/g, "")
    .replace(/[^a-z0-9\s_-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "");

  if (!roomId) {
    return {
      ok: false,
      code: "INVALID_ROOM_NAME",
      message: "Room name does not contain supported characters."
    };
  }

  return { ok: true, value: { id: roomId, name: displayName } };
}

function normalizeRoomId(roomId) {
  const raw = normalizeWhitespaceTrim(roomId);
  if (!raw) {
    return { ok: false, code: "INVALID_ROOM_ID", message: "roomId is required." };
  }
  const normalized = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[-_]+|[-_]+$/g, "");

  if (!normalized) {
    return { ok: false, code: "INVALID_ROOM_ID", message: "roomId is invalid." };
  }
  return { ok: true, value: normalized };
}

function validateMessagePayload(message, opts = {}) {
  const maxLen = opts.maxMessageLength ?? DEFAULTS.maxMessageLength;
  if (!isObject(message)) {
    return { ok: false, code: "INVALID_MESSAGE", message: "message must be an object." };
  }
  if (!["message", "emote"].includes(message.type)) {
    return { ok: false, code: "INVALID_MESSAGE_TYPE", message: "Unsupported message type." };
  }
  const text = normalizeWhitespaceTrim(message.text);
  if (!text) {
    return { ok: false, code: "INVALID_MESSAGE", message: "Message text cannot be empty." };
  }
  if (text.length > maxLen) {
    return {
      ok: false,
      code: "MESSAGE_TOO_LONG",
      message: `Message must be ${maxLen} characters or fewer.`
    };
  }
  return { ok: true, value: { type: message.type, text } };
}

module.exports = {
  DEFAULTS,
  isObject,
  validateName,
  validateHelloNameOrFallback,
  parseAvatarId,
  normalizeRoomName,
  normalizeRoomId,
  validateMessagePayload,
  generateGuestName
};
