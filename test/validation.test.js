const test = require("node:test");
const assert = require("node:assert/strict");

const {
  validateName,
  validateHelloNameOrFallback,
  parseAvatarId,
  normalizeRoomName,
  normalizeRoomId,
  validateMessagePayload
} = require("../server/validation");

test("validateName rejects spaces and enforces max length", () => {
  assert.equal(validateName("abc").ok, true);
  assert.equal(validateName("two words").ok, false);
  assert.equal(validateName("x".repeat(25), { maxNameLength: 24 }).ok, false);
});

test("hello name falls back to guest when invalid", () => {
  const result = validateHelloNameOrFallback("bad name");
  assert.equal(result.ok, true);
  assert.match(result.value, /^guest\d{4}$/);
});

test("avatarId must be integer", () => {
  assert.equal(parseAvatarId(42).ok, true);
  assert.equal(parseAvatarId("42").ok, false);
});

test("room name normalization creates slug id", () => {
  const result = normalizeRoomName(" My Cool Room! ");
  assert.equal(result.ok, true);
  assert.deepEqual(result.value, { id: "my-cool-room", name: "My Cool Room!" });
  assert.equal(normalizeRoomId(" My Cool Room ").value, "my-cool-room");
});

test("message payload validation trims and rejects empty", () => {
  const ok = validateMessagePayload({ type: "emote", text: " waves " }, { maxMessageLength: 400 });
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.value, { type: "emote", text: "waves" });

  const bad = validateMessagePayload({ type: "message", text: "   " });
  assert.equal(bad.ok, false);
});
