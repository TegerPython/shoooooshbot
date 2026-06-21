# WhisperBot

A Telegram bot that lets users send private whispers in group chats — only the intended recipient(s) can read or hear them.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server + Telegram bot (port 8080)
- `pnpm run typecheck` — full typecheck across all packages
- Required env: `TELEGRAM_BOT_TOKEN` — Telegram bot token from @BotFather

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- Bot: grammy (externalized from esbuild bundle — see build.mjs)
- Whisper storage: in-memory Map with 24h TTL, 30-min cleanup interval
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/api-server/src/bot/index.ts` — bot setup, text/voice message handlers, callback handler
- `artifacts/api-server/src/bot/commands.ts` — /start and /help commands with tutorial buttons
- `artifacts/api-server/src/bot/parser.ts` — whisper message and caption parsing logic
- `artifacts/api-server/src/bot/whisper-store.ts` — in-memory whisper store with TTL cleanup
- `artifacts/api-server/src/index.ts` — server entrypoint, starts bot after Express

## Architecture decisions

- **grammy externalized from esbuild**: grammy uses dynamic `require('./platform.node')` that esbuild can't bundle. Must stay in the `external` list in `build.mjs`.
- **In-memory store**: No database needed for MVP. Whispers expire after 24h. Simple and fast.
- **Long polling (not webhooks)**: Simpler setup; works everywhere including Railway without extra config.
- **Recipient verification**: Supports both `text_mention` entities (have user IDs) and `mention` entities (only have @username). Callback handler checks both `ctx.from.id` and `ctx.from.username`.
- **Group card editing**: The bot captures the sent card's message_id and edits it after open/burn to reflect state.

## Product

WhisperBot (@shoooooshbot) allows group members to send whisper messages that only specific recipients can see or hear.

### Trigger modes

1. **Explicit tag** — `@shoooooshbot @recipient1 @recipient2 your message`
2. **Swipe-reply** — reply to a message, then type `@shoooooshbot your message`

### Whisper types

| Type | How to send | How it opens |
|------|-------------|--------------|
| Text | `@shoooooshbot @recipient message` | Popup in group (DM if >200 chars) |
| Voice | Voice note with caption `@shoooooshbot @recipient` | Sent to recipient's DM |

### Features

- **Open 📖** — only the correct recipient(s) can open; others see "🚫 not for you"
- **Burn 🔥** — recipient can destroy the whisper without reading; group card updates to "burned"
- **Multi-recipient** — tag multiple people; all can open independently
- **Long message support** — messages >200 chars are delivered in full via DM
- **Voice whispers** — voice note is sent to recipient DM and card is marked opened
- **Original message deleted** — requires bot admin + Delete Messages permission
- **Whispers expire** — after 24 hours
- **/start and /help** — private DM tutorial with 4 guided buttons (single, multi, reply, voice)

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

- **Bot needs Delete Messages admin permission** to hide the original whisper command. Without it, the command text remains visible, but the whisper card still works.
- **Long whispers (>200 chars)** and **voice whispers**: require the recipient to have sent `/start` to the bot in DM first for delivery to work.
- **@username vs text_mention**: When tagging users with @username, Telegram only provides the username string (not user ID). The bot verifies by both ID and username.
- **Voice whispers need caption**: The voice note must have a caption mentioning `@shoooooshbot` (and optionally `@recipient`), or be sent as a reply.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
