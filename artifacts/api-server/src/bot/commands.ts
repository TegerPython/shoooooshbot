import type { Bot } from "grammy";
import { InlineKeyboard } from "grammy";

const TUTORIAL_PREFIX = "tutorial:";

export const TUTORIAL = {
  SINGLE: `${TUTORIAL_PREFIX}single`,
  MULTI: `${TUTORIAL_PREFIX}multi`,
  REPLY: `${TUTORIAL_PREFIX}reply`,
  VOICE: `${TUTORIAL_PREFIX}voice`,
} as const;

const WELCOME = `👋 <b>Welcome to WhisperBot!</b>

I let you send <b>private whisper messages</b> in group chats — only your chosen recipient can read them. Everyone else just sees a locked card.

<b>What I can do:</b>
• 🔒 Text whispers — only the recipient can open
• 🎙️ Voice whispers — heard once, then gone
• 🔥 Burn option — recipient can destroy without reading
• 👥 Multi-recipient whispers

Choose a tutorial below to see how each one works:`;

const tutorials: Record<string, string> = {
  single: `<b>Single Whisper</b> 🔒

Send a private text message to one person in a group:

<code>@shoooooshbot @username your secret message</code>

<b>Example:</b>
<code>@shoooooshbot @john Hey, can you keep tonight a secret? 🤫</code>

The bot will:
1. Delete your original message
2. Post a locked card visible to everyone
3. Only @john can open it — others get "🚫 not for you"`,

  multi: `<b>Multi-Recipient Whisper</b> 👥

Tag multiple people — all of them can open the whisper:

<code>@shoooooshbot @user1 @user2 @user3 your message</code>

<b>Example:</b>
<code>@shoooooshbot @anna @sara @mike Party at mine Friday, don't tell the others 🎉</code>

All tagged people can open it independently.`,

  reply: `<b>Reply Whisper</b> 💬

Swipe left on any message → reply → mention the bot:

<code>@shoooooshbot your secret message</code>

No need to tag anyone — the whisper automatically goes to the person whose message you replied to.

<b>Example:</b>
Swipe on Alex's message → type:
<code>@shoooooshbot I actually agree with you but didn't want to say it out loud 😅</code>`,

  voice: `<b>Voice Whisper</b> 🎙️

Send a secret voice note that plays once in DM:

<b>Option A — Reply:</b>
Swipe on someone's message → record a voice note → add caption:
<code>@shoooooshbot</code>

<b>Option B — Explicit tag:</b>
Record a voice note → set caption to:
<code>@shoooooshbot @username</code>

The recipient gets a "Listen 🎙️" button. Once they tap it, the voice is sent to their DM and the group card is marked as opened.`,
};

export function registerCommands(bot: Bot): void {
  bot.command("start", async (ctx) => {
    if (ctx.chat.type !== "private") return;

    const keyboard = new InlineKeyboard()
      .text("Single Whisper 🔒", TUTORIAL.SINGLE)
      .text("Multi-Recipient 👥", TUTORIAL.MULTI)
      .row()
      .text("Reply Whisper 💬", TUTORIAL.REPLY)
      .text("Voice Whisper 🎙️", TUTORIAL.VOICE);

    await ctx.reply(WELCOME, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });
  });

  bot.command("help", async (ctx) => {
    if (ctx.chat.type !== "private") return;

    const keyboard = new InlineKeyboard()
      .text("Single Whisper 🔒", TUTORIAL.SINGLE)
      .text("Multi-Recipient 👥", TUTORIAL.MULTI)
      .row()
      .text("Reply Whisper 💬", TUTORIAL.REPLY)
      .text("Voice Whisper 🎙️", TUTORIAL.VOICE);

    await ctx.reply(WELCOME, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });
  });

  bot.on("callback_query:data", async (ctx, next) => {
    const data = ctx.callbackQuery.data;
    if (!data.startsWith(TUTORIAL_PREFIX)) return next();

    const key = data.slice(TUTORIAL_PREFIX.length);
    const text = tutorials[key];
    if (!text) return next();

    await ctx.answerCallbackQuery();
    await ctx.reply(text, { parse_mode: "HTML" });
  });
}
