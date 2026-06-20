# WhisperBot

A Telegram bot that lets users send private whispers in group chats — only the intended recipient(s) can read them.

## Run & Operate

- `pnpm --filter @workspace/api-server run dev` — run the API server + Telegram bot (port 5000)
- `pnpm run typecheck` — full typecheck across all packages
- `pnpm run build` — typecheck + build all packages
- Required env: `TELEGRAM_BOT_TOKEN` — Telegram bot token from @BotFather

## Stack

- pnpm workspaces, Node.js 24, TypeScript 5.9
- API: Express 5
- Bot: grammy (externalized from esbuild bundle — see build.mjs)
- Whisper storage: in-memory Map with 24h TTL, 30-min cleanup interval
- Build: esbuild (CJS bundle)

## Where things live

- `artifacts/api-server/src/bot/index.ts` — bot setup, message handler, callback handler
- `artifacts/api-server/src/bot/parser.ts` — whisper message parsing logic
- `artifacts/api-server/src/bot/whisper-store.ts` — in-memory whisper store with TTL cleanup
- `artifacts/api-server/src/index.ts` — server entrypoint, starts bot after Express

## Architecture decisions

- **grammy externalized from esbuild**: grammy uses dynamic `require('./platform.node')` that esbuild can't bundle. Must stay in the `external` list in `build.mjs`.
- **In-memory store**: No database needed for MVP. Whispers expire after 24h. Simple and fast.
- **Long polling (not webhooks)**: Simpler setup; works everywhere including Railway without extra config.
- **Recipient verification**: Supports both `text_mention` entities (have user IDs) and `mention` entities (only have @username). Callback handler checks both `ctx.from.id` and `ctx.from.username`.

## Product

WhisperBot (@shoooooshbot) allows group members to send whisper messages that only specific recipients can see.

**Trigger modes:**
1. `@shoooooshbot @recipient1 @recipient2 your message` — whisper to tagged users
2. Swipe-reply to a message, then `@shoooooshbot your message` — whisper to the replied-to user

**Features:**
- Multi-recipient whispers (tag multiple people)
- Long message support (200+ chars delivered via DM automatically)
- Whisper card posted publicly, content hidden behind a button
- Only the correct recipient(s) can open it; everyone else sees "not for you"
- Original message deleted (requires bot to be admin with Delete Messages permission)
- Whispers expire after 24 hours

## User preferences

_Populate as you build — explicit user instructions worth remembering across sessions._

## Gotchas

- **Bot needs Delete Messages admin permission** to hide the original whisper command message. Without it, the command text remains visible, but the whisper card still works.
- **Long whispers (>200 chars)**: The popup shows a truncated preview. Full content is sent via DM. The recipient must have started a DM with the bot first (`/start`) for DM delivery to work.
- **@username vs text_mention**: When tagging users with @username, Telegram only provides the username string (not user ID) in the entity. The bot verifies recipients by both ID and username.

## Pointers

- See the `pnpm-workspace` skill for workspace structure, TypeScript setup, and package details
