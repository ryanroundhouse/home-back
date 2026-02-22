# RG Chat Backend

Production-oriented WebSocket backend for a vanilla HTML/CSS/JS chatroom frontend.

Features:
- Anonymous WebSocket chat (`rg-chat-v1` protocol)
- Room discovery / creation / joining
- SQLite persistence (rooms + messages)
- Join returns most recent 500 messages (oldest-to-newest)
- Per-connection profile updates (`name`, `avatarId`)
- Basic rate limiting and heartbeat keepalive
- Structured JSON logs with `pino`

## Stack

- Node.js 20+
- `ws`
- `better-sqlite3`
- `pino`

## Quick Start (Local)

1. Install dependencies:

```bash
npm install
```

2. Copy env config:

```bash
cp .env.example .env
```

3. Start the server:

```bash
npm run dev
```

4. Production-style run:

```bash
npm start
```

Default endpoint:
- `ws://localhost:8080/` (configurable via `WS_PATH`, `PORT`)

Health check:
- `GET /healthz`

## Environment Variables

See `.env.example`. Important values:

- `HOST`, `PORT`
- `WS_PATH` (default `/`)
- `DB_PATH` (SQLite file path)
- `ALLOWED_ORIGINS` (comma-separated origins or `*`)
- `MAX_NAME_LENGTH`, `MAX_ROOM_NAME_LENGTH`, `MAX_MESSAGE_LENGTH`
- `HISTORY_LIMIT` (server caps to 500 even if larger)
- rate limit settings

## Protocol

Implemented per the requested `rg-chat-v1` JSON message contract:
- Client types: `hello`, `set_profile`, `create_room`, `join_room`, `send_message`, `ping`
- Server types: `welcome`, `room_list`, `joined_room`, `message`, `profile_ack`, `pong`, `error`

Notes:
- `hello` must be sent first.
- Invalid `hello.profile.name` falls back to a generated `guest####`.
- `set_profile` uses strict validation and returns `error` on invalid name/avatar.
- `send_message` only succeeds for the currently joined room.

## Data Persistence / Migrations

The server uses SQLite and creates/migrates schema automatically on startup using `PRAGMA user_version`.

Current schema includes:
- `rooms`
- `messages`
- indexes on `messages(room_id, ts)` and `rooms(last_message_ts)`

Migration strategy:
- Increment `user_version`
- Add a new migration block in `server/db.js`
- Keep migrations forward-only

## Running Tests

```bash
npm test
```

Tests cover:
- validation and normalization rules
- SQLite message persistence and 500-message join history behavior
- protocol flow (hello/create/join/send/profile/reconnect history)

## Production Deployment (Recommended)

Run the Node process on a local port (example `127.0.0.1:8080`) and terminate TLS in a reverse proxy.

Recommended public endpoint:
- `wss://rgbot.graham.pub:8443`

### Nginx example (`8443`)

```nginx
server {
    listen 8443 ssl http2;
    server_name rgbot.graham.pub;

    ssl_certificate     /etc/letsencrypt/live/rgbot.graham.pub/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/rgbot.graham.pub/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_http_version 1.1;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_read_timeout 65s;
    }
}
```

If using proxy headers, set:

```env
TRUST_PROXY=true
ALLOWED_ORIGINS=https://your-frontend-origin.example
```

### Caddy example (`8443`)

```caddyfile
https://rgbot.graham.pub:8443 {
    reverse_proxy 127.0.0.1:8080
}
```

For stricter origin enforcement, set `ALLOWED_ORIGINS` to your frontend site origin(s).

## Ops Notes

- Heartbeat uses WebSocket ping/pong; dead clients are terminated.
- Malformed JSON and unknown message types return structured `error` messages.
- Logs are structured JSON suitable for systemd/journald or log shipping.
- The client can reconnect and re-send `hello` with `resumeRoomId` to restore room context.

## Example Frontend Endpoint

With the proxy config above, the frontend should connect to:

- `wss://rgbot.graham.pub:8443`

If you change the path (`WS_PATH=/ws`), the frontend endpoint becomes:

- `wss://rgbot.graham.pub:8443/ws`
