import type { Bot, Context, NextFunction } from "grammy";
import { InlineKeyboard } from "grammy";
import { getStats } from "./whisper-store";

const CB = {
  LEARN:  "t:learn",
  VOICE:  "t:voice",
  EXAMPLES: "t:examples",
  BACK:   "t:back",
} as const;

const BOT_USERNAME = "shoooooshbot";

function welcomeText(): string {
  const { groups, today } = getStats();
  return (
    `👋 <b>Shush</b>\n\n` +
    `Send private whispers inside group chats — only the right people can open them.\n\n` +
    `━━━━━━━━━━━━━━━━━━━━\n\n` +
    `Groups using Shush: <b>${groups || "—"}</b>\n` +
    `Whispers sent today: <b>${today || "—"}</b>`
  );
}

function welcomeKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("📖 Learn", CB.LEARN)
    .text("🎙 Voice Whispers", CB.VOICE)
    .row()
    .text("💬 Examples", CB.EXAMPLES)
    .url("➕ Add To Group", `https://t.me/${BOT_USERNAME}?startgroup=true`);
}

// ── Tutorial screens (chat-style simulation, edit in-place) ────────────────

const LEARN_TEXT =
`📖 <b>How it works</b>

<b>You type in your group:</b>
<code>@shushbot @john meet me outside</code>

<b>Group sees:</b>

🔒 Whisper
For: John

[ Open 📖 ]  [ Burn 🔥 ]

<b>John taps Open →</b>
💬 meet me outside

<b>Anyone else taps →</b>
🚫 Not for you`;

const VOICE_TEXT =
`🎙 <b>Voice Whisper</b>

<b>In a group, reply to John's message:</b>
<code>/whispervoice</code>

<b>Group sees (auto-deletes in 5s):</b>
📱 Alex check DM

<b>Bot DMs you:</b>
🎙 Send me a voice note

<b>You record &amp; send → John gets in DM:</b>
🎙 Voice message from Alex
[ 🔊 Play ]

<b>Bot confirms:</b>
✅ Delivered`;

const EXAMPLES_TEXT =
`💬 <b>Examples</b>

<b>Single:</b>
<code>@shushbot @sara you free tonight?</code>

🔒 Whisper
For: Sara
[ Open 📖 ]  [ Burn 🔥 ]

─────────────

<b>Multi:</b>
<code>@shushbot @anna @mike party at mine</code>

🔒 Whisper
For: Anna, Mike
[ Open 📖 ]

Anna opens → 💬 party at mine
Card: Read by: Anna

Mike opens →
📖 Whisper read

─────────────

<b>Reply whisper:</b>
↩️ Swipe someone's message →
<code>@shushbot can't say this out loud</code>

🔒 Whisper
For: [replied person]
[ Open 📖 ]  [ Burn 🔥 ]`;

const backKeyboard = () => new InlineKeyboard().text("← Back", CB.BACK);

// ── Registration ───────────────────────────────────────────────────────────

export function registerCommands(bot: Bot): void {
  const sendWelcome = async (ctx: Context) => {
    await ctx.reply(welcomeText(), {
      parse_mode: "HTML",
      reply_markup: welcomeKeyboard(),
    });
  };

  // Auto-welcome when user opens bot DM for the first time
  bot.on("my_chat_member", async (ctx: Context) => {
    const update = ctx.myChatMember;
    if (!update) return;
    const isPrivate = ctx.chat?.type === "private";
    const wasNone =
      update.old_chat_member.status === "kicked" ||
      update.old_chat_member.status === "left";
    const isNowMember = update.new_chat_member.status === "member";
    if (isPrivate && wasNone && isNowMember) await sendWelcome(ctx);
  });

  bot.command("start", async (ctx: Context) => {
    if (ctx.chat?.type !== "private") return;
    await sendWelcome(ctx);
  });

  bot.command("help", async (ctx: Context) => {
    if (ctx.chat?.type !== "private") return;
    await sendWelcome(ctx);
  });

  // Any unrecognised DM text → show welcome
  bot.on("message", async (ctx: Context, next: NextFunction) => {
    if (ctx.chat?.type !== "private") return next();
    const text = (ctx.message as { text?: string } | undefined)?.text ?? "";
    if (text.startsWith("/")) return next();
    if ((ctx.message as { voice?: unknown })?.voice) return next();
    await sendWelcome(ctx);
  });

  // Tutorial callbacks — all edit in-place, no new messages
  bot.on("callback_query:data", async (ctx: Context, next: NextFunction) => {
    const data = ctx.callbackQuery?.data ?? "";

    if (data === CB.BACK) {
      await ctx.answerCallbackQuery();
      await ctx.editMessageText(welcomeText(), {
        parse_mode: "HTML",
        reply_markup: welcomeKeyboard(),
      });
      return;
    }

    const screens: Record<string, string> = {
      [CB.LEARN]: LEARN_TEXT,
      [CB.VOICE]: VOICE_TEXT,
      [CB.EXAMPLES]: EXAMPLES_TEXT,
    };

    if (screens[data]) {
      await ctx.answerCallbackQuery();
      await ctx.editMessageText(screens[data]!, {
        parse_mode: "HTML",
        reply_markup: backKeyboard(),
      });
      return;
    }

    return next();
  });
}

export async function registerBotCommands(bot: Bot): Promise<void> {
  await bot.api.setMyCommands([
    { command: "start",        description: "Open menu" },
    { command: "help",         description: "Open menu" },
    { command: "shush",        description: "Quick whisper (reply or @mention)" },
    { command: "whispervoice", description: "Anonymous voice note (reply in a group)" },
  ]);
}
