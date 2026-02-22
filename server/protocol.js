const PROTOCOL_VERSION = "rg-chat-v1";

const CLIENT_TYPES = {
  HELLO: "hello",
  SET_PROFILE: "set_profile",
  CREATE_ROOM: "create_room",
  JOIN_ROOM: "join_room",
  SEND_MESSAGE: "send_message",
  PING: "ping"
};

const SERVER_TYPES = {
  WELCOME: "welcome",
  ROOM_LIST: "room_list",
  JOINED_ROOM: "joined_room",
  MESSAGE: "message",
  PROFILE_ACK: "profile_ack",
  PONG: "pong",
  ERROR: "error"
};

const MESSAGE_KINDS = new Set(["message", "emote"]);

module.exports = {
  PROTOCOL_VERSION,
  CLIENT_TYPES,
  SERVER_TYPES,
  MESSAGE_KINDS
};
