import type { Bot, Context, NextFunction } from "grammy";
import { InlineKeyboard } from "grammy";
import { getStats } from "./whisper-store";

const CB = {
  LEARN:    "t:learn",
  VOICE:    "t:voice",
  EXAMPLES: "t:examples",
  BACK:     "t:back",
} as const;

const BOT_USERNAME = "shoooooshbot";

function welcomeText(): string {
  const { groups, today } = getStats();
  return (
    `👋 <b>Shush</b>\n\n` +
    `Send private whispers in group chats — only the person you choose can open them.\n\n` +
    `🔒 Text &amp; voice whispers\n` +
    `🔥 Burn option — destroy before anyone reads it\n` +
    `👥 Whisper to multiple people at once\n` +
    `⏳ Messages expire after 24h — nothing stored permanently\n\n` +
    `We don't log content. Your whispers stay yours.\n\n` +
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

// ── Tutorial screens ────────────────────────────────────────────────────────

const LEARN_TEXT =
`📖 <b>What Shush does</b>

Your message disappears and gets replaced by a locked card in the group. Only the person you chose can open it — everyone else is blocked.

━━━━━━━━━━━━━━━━

<b>[ Open 📖 ]</b>
The recipient taps this to read your whisper privately in a popup. No one else sees it, ever.

<b>[ Burn 🔥 ]</b>
The recipient destroys the whisper without reading it. Gone from the card and from memory instantly — not even you can retrieve it.

━━━━━━━━━━━━━━━━

🔒 Expires in 24h automatically
✉️ Content is never logged or stored
🚫 Never shared with third parties

Got feedback or ideas? We're always improving.`;

const VOICE_TEXT =
`🎙 <b>Voice Whisper — Live scenario</b>

<b>Alex replies to John's message in the group:</b>
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
↩️ <i>Replying to John</i>
<code>/whispervoice</code>
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄

<b>Group sees (5 seconds, then gone):</b>
📱 Alex check DM

<b>Alex's DM from bot:</b>
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
🎙 Send me a voice note — I'll relay it to John.
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄

<b>Alex records &amp; sends a voice note 🎤</b>

<b>John's DM:</b>
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
🎙 Voice message from Alex
▶  ━━━━●━━━  0:07
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄

<b>Alex's DM:</b>
✅ Delivered`;

const EXAMPLES_TEXT =
`💬 <b>Examples</b>

<b>— Single whisper —</b>
<code>@shushbot @sara tonight at 9?</code>
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
🔒 Whisper
For: Sara
[ Open 📖 ]  [ Burn 🔥 ]
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
Sara opens → 💬 tonight at 9?
Others → 🚫 Not for you

<b>— Multi-recipient —</b>
<code>@shushbot @anna @mike don't tell the rest</code>
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
🔒 Whisper
For: Anna, Mike
[ Open 📖 ]
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
Anna opens → Read by: Anna  [ Open 📖 ]
Mike opens → 📖 Whisper read

<b>— Reply whisper —</b>
↩️ <i>Replying to John</i>
<code>@shushbot I actually agree with you</code>
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
🔒 Whisper
For: John
[ Open 📖 ]  [ Burn 🔥 ]
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
John opens → 💬 I actually agree with you
John burns → 🔥 Whisper burnt`;

const backKeyboard = () => new InlineKeyboard().text("← Back", CB.BACK);

// ── Registration ────────────────────────────────────────────────────────────

export function registerCommands(bot: Bot): void {
  const sendWelcome = async (ctx: Context) => {
    await ctx.reply(welcomeText(), {
      parse_mode: "HTML",
      reply_markup: welcomeKeyboard(),
    });
  };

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

  bot.on("message", async (ctx: Context, next: NextFunction) => {
    if (ctx.chat?.type !== "private") return next();
    const text = (ctx.message as { text?: string } | undefined)?.text ?? "";
    if (text.startsWith("/")) return next();
    if ((ctx.message as { voice?: unknown })?.voice) return next();
    await sendWelcome(ctx);
  });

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
      [CB.LEARN]:    LEARN_TEXT,
      [CB.VOICE]:    VOICE_TEXT,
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
