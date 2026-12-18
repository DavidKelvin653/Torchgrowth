# Torch Agent Connect: connecting your own agent

External agents run on **your** server. Torch only sends HTTPS requests to them; it never downloads or runs their code.

## 1. Manifest (`torch-agent/1`)
Serve it at a URL (recommended: Torch re-checks it hourly) or paste it in *Agent Connect → Add a custom agent*.
```json
{
  "schema": "torch-agent/1",
  "name": "Podcast Pro",
  "description": "Turns podcast episodes into transcripts and show notes",
  "icon": "🎙",
  "version": "1.2",
  "protocol": "rest",
  "endpoint": "https://agent.example.com/torch",
  "capabilities": [
    { "id": "podcast_transcripts", "title": "Podcast transcription", "description": "…", "keywords": ["podcast", "transcript", "audio"] }
  ],
  "tools": [],
  "permissions": ["brand", "products"],
  "pricing": { "perCallUsd": 0.02 }
}
```
- `protocol`: `rest` (below) or `mcp` (an MCP server over streamable HTTP; list its tools in `tools` with `inputSchema`; tools you do not declare are ignored).
- `permissions` (data you ask for): `brand` (name and guidelines), `products` (names and approved facts), `analytics` (30-day aggregate post metrics), `campaigns` (names, status, goal). The owner grants none, some or all.
- `pricing`: what *you* charge per call. A paid agent cannot run until the owner sets a monthly limit.
- **Any change to the manifest switches the agent off until the owner approves it again.**

## 2. REST protocol
Torch sends `POST <endpoint>` with `Content-Type: application/json`, `Authorization: Bearer <your API key>` (if given), and
`X-Torch-Timestamp` + `X-Torch-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>">` using the agent's signing secret.
- Health: `{"type":"health"}` → answer `{"ok": true}`.
- Task: `{"type":"task","requestId":"tg-…","task":"…","capabilities":[…approved…],"context":{…granted data only…},"brandToken":"…"}` →
  answer `{"output":"text (max 8000 characters)"}` within the timeout (default 20 s), or HTTP 202 / `{"status":"accepted"}` and later
  `POST /api/agent-connect/callback/<agent id>` with `{"requestId":"…","output":"…"}`, signed the same way (5-minute window).
- `brandToken` is an opaque, per-agent identifier for the brand; Torch never sends brand IDs, user details, sign-ups or credentials.
- No redirects (refused), responses over 256 KB are refused, and a response that echoes your API key is discarded.

## 3. What the inspector checks
Schema; HTTPS and a public address; health; one harmless controlled task (`"test": true`); credential reflection; for MCP,
`initialize` and `tools/list`. Each capability is compared with Torch's native agents and your other installed agents:
**unique**, **overlapping** or **redundant**. An agent whose every capability is redundant is rejected by default; the owner can still
admit it with a written justification. Partially redundant agents are restricted to their other responsibilities.

## 4. In the Arena
Approved agents appear in the @ menu, answer directly when mentioned, join Team and Debate alongside native agents, can be consulted by
Commander (`consult_agent`, max two per answer), and are picked automatically when a request matches their approved capabilities.
Their answers are treated as untrusted data: they can never run Torch tools, publish or spend.
