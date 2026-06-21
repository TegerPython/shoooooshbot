import type { Bot } from "grammy";
import { InlineKeyboard } from "grammy";

export const CB = {
  TUTORIAL_SINGLE: "t:single",
  TUTORIAL_MULTI:  "t:multi",
  TUTORIAL_REPLY:  "t:reply",
  TUTORIAL_VOICE:  "t:voice",
  TUTORIAL_BACK:   "t:back",
} as const;

const BOT = "@shoooooshbot";

const WELCOME_TEXT =
`👋 <b>WhisperBot</b>

Send private messages in any group — only your recipient sees it.

Choose a whisper type to see how it works:`;

function welcomeKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .text("Single 🔒",     CB.TUTORIAL_SINGLE)
    .text("Multi 👥",      CB.TUTORIAL_MULTI)
    .row()
    .text("Reply 💬",      CB.TUTORIAL_REPLY)
    .text("Voice 🎙️",     CB.TUTORIAL_VOICE);
}

const DEMOS: Record<string, string> = {
  single:
`🔒 <b>Single Whisper</b>

<b>You type in the group:</b>
<code>${BOT} @john meet me outside in 5</code>

<b>Group sees:</b>
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
🔒 <b>Whisper</b>
<b>For:</b> @john
<i>Only they can read this.</i>

[ Open 📖 ]  [ Burn 🔥 ]
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
@john taps <b>Open</b> → sees your message.
Anyone else taps → 🚫 <i>not for you.</i>`,

  multi:
`👥 <b>Multi-Recipient Whisper</b>

<b>You type in the group:</b>
<code>${BOT} @anna @sara @mike party friday, shhh</code>

<b>Group sees:</b>
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
🔒 <b>Whisper</b>
<b>For:</b> @anna, @sara, @mike
<i>Only they can read this.</i>

[ Open 📖 ]
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
All three can open it independently.`,

  reply:
`💬 <b>Reply Whisper</b>

<b>Swipe any message → reply → type:</b>
<code>${BOT} I actually agree with you 😅</code>

No need to tag anyone — the whisper goes to whoever sent that message.

<b>Group sees:</b>
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
🔒 <b>Whisper</b>
<b>For:</b> Alex
<i>Only they can read this.</i>

[ Open 📖 ]  [ Burn 🔥 ]
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄`,

  voice:
`🎙️ <b>Voice Whisper</b>

<b>In the group, reply to someone's message and type:</b>
<code>/whispervoice</code>

Bot DMs you privately asking for a voice note.
You record → send → bot relays it anonymously.

<b>Recipient's DM:</b>
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
🎙️ <b>Anonymous voice message</b>
[ 🔊 Play ]
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
No username. No trace.`,
};

export function registerCommands(bot: Bot): void {
  const showWelcome = async (ctx: Parameters<Parameters<Bot["on"]>[1]>[0]) => {
    await ctx.reply(WELCOME_TEXT, {
      parse_mode: "HTML",
      reply_markup: welcomeKeyboard(),
    });
  };

  bot.command("start", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    await showWelcome(ctx);
  });

  bot.command("help", async (ctx) => {
    if (ctx.chat.type !== "private") return;
    await showWelcome(ctx);
  });

  bot.on("callback_query:data", async (ctx, next) => {
    const data = ctx.callbackQuery.data;

    if (data === CB.TUTORIAL_BACK) {
      await ctx.answerCallbackQuery();
      await ctx.editMessageText(WELCOME_TEXT, {
        parse_mode: "HTML",
        reply_markup: welcomeKeyboard(),
      });
      return;
    }

    const key = data.startsWith("t:") ? data.slice(2) : null;
    if (!key || !DEMOS[key]) return next();

    await ctx.answerCallbackQuery();
    await ctx.editMessageText(DEMOS[key]!, {
      parse_mode: "HTML",
      reply_markup: new InlineKeyboard().text("← Back", CB.TUTORIAL_BACK),
    });
  });
}
