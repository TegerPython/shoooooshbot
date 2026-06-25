import type { Bot, Context, NextFunction } from "grammy";
import { InlineKeyboard } from "grammy";
import { getStats } from "./whisper-store";

const CB = {
  LEARN:     "t:learn",
  VOICE:     "t:voice",
  EXAMPLES:  "t:examples",
  VOICE_TIP: "t:voice_tip",
  BACK:      "t:back",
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

<b>Group gets notified:</b>
🎙 John, you have a voice whisper from Alex — check your DM.

<b>Alex's DM:</b>
✅ Delivered`;

// Examples text — note: switchInlineCurrent auto-prepends "@botname " to the query string,
// so the query must NOT include @botname at the start.
const EXAMPLES_TEXT =
`💬 <b>How to send a whisper</b>

Mention <b>@${BOT_USERNAME}</b> in a group, tag your recipient(s), then write your message.
Or use <code>/shush @recipient your message</code> as a shortcut.

Whispers are automatically deleted after 24 hours.

<i>Tap a template below — it pastes straight into your message box ↓</i>`;

const backKeyboard = () => new InlineKeyboard().text("← Back", CB.BACK);

function examplesKeyboard(): InlineKeyboard {
  // switchInlineCurrent query is prefixed with "@shoooooshbot " automatically by Telegram
  // So the query should start directly with recipients, e.g. "@username message"
  return new InlineKeyboard()
    .switchInlineCurrent("Single 👤", "@username Only you can see this")
    .switchInlineCurrent("Multi 👥", "@username1 @username2 Secret between us")
    .row()
    .switchInlineCurrent("All 🌐", "Come take a look")
    .text("Voice 🎙", CB.VOICE_TIP)
    .row()
    .text("← Back", CB.BACK);
}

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

  // Any unrecognised DM text → show welcome
  bot.on("message", async (ctx: Context, next: NextFunction) => {
    if (ctx.chat?.type !== "private") return next();
    const text = (ctx.message as { text?: string } | undefined)?.text ?? "";
    if (text.startsWith("/")) return next();
    if ((ctx.message as { voice?: unknown })?.voice) return next();
    await sendWelcome(ctx);
  });

  // Tutorial callbacks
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

    if (data === CB.VOICE_TIP) {
      await ctx.answerCallbackQuery({
        text: "↩️ In a group, swipe-reply to someone's message → send /whispervoice → record a voice note and send it in the bot DM.",
        show_alert: true,
      });
      return;
    }

    const simpleScreens: Record<string, string> = {
      [CB.LEARN]: LEARN_TEXT,
      [CB.VOICE]: VOICE_TEXT,
    };

    if (simpleScreens[data]) {
      await ctx.answerCallbackQuery();
      await ctx.editMessageText(simpleScreens[data]!, {
        parse_mode: "HTML",
        reply_markup: backKeyboard(),
      });
      return;
    }

    if (data === CB.EXAMPLES) {
      await ctx.answerCallbackQuery();
      await ctx.editMessageText(EXAMPLES_TEXT, {
        parse_mode: "HTML",
        reply_markup: examplesKeyboard(),
      });
      return;
    }

    return next();
  });
}

export async function registerBotCommands(bot: Bot): Promise<void> {
  // Private chats: start and help only
  await bot.api.setMyCommands(
    [
      { command: "start", description: "Open menu" },
      { command: "help",  description: "Open menu" },
    ],
    { scope: { type: "all_private_chats" } },
  );

  // Group chats: whisper commands only
  await bot.api.setMyCommands(
    [
      { command: "shush",        description: "Send a whisper (@mention or reply)" },
      { command: "whispervoice", description: "Voice whisper — reply to someone first" },
    ],
    { scope: { type: "all_group_chats" } },
  );
}
