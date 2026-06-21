import type { Bot, Context, NextFunction } from "grammy";
import { InlineKeyboard } from "grammy";

const CB = {
  TUTORIAL_VOICE: "t:voice",
  TUTORIAL_BACK:  "t:back",
} as const;

const BOT_NAME = "shoooooshbot";

const WELCOME_TEXT =
`👋 <b>WhisperBot</b>

Send private messages in group chats — only your recipient sees it.

<b>Commands:</b>
/shush — quick text whisper (in a group)
/whispervoice — anonymous voice note (reply in a group)
/help — show this menu

Tap a button below to try a format or learn more:`;

export function welcomeKeyboard(): InlineKeyboard {
  return new InlineKeyboard()
    .switchInline("Single 🔒", `@username your secret message`)
    .switchInline("Multi 👥", `@user1 @user2 your secret message`)
    .row()
    .switchInline("Reply 💬", `your secret message`)
    .text("Voice 🎙️", CB.TUTORIAL_VOICE);
}

const VOICE_DEMO =
`🎙️ <b>Voice Whisper</b>

In any group:
1. Swipe-reply on someone's message
2. Type <code>/whispervoice</code> and send
3. I'll DM you asking for a voice note
4. Record → send → I relay it anonymously

<b>Recipient sees:</b>
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄
🎙️ <b>Voice message from [Name]</b>
[ 🔊 Voice note ]
┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄┄`;

export function registerCommands(bot: Bot): void {
  const sendWelcome = async (ctx: Context) => {
    await ctx.reply(WELCOME_TEXT, {
      parse_mode: "HTML",
      reply_markup: welcomeKeyboard(),
    });
  };

  // Auto-welcome when someone starts the bot DM for the first time
  bot.on("my_chat_member", async (ctx: Context) => {
    const update = ctx.myChatMember;
    if (!update) return;
    const isPrivate = ctx.chat?.type === "private";
    const wasNone = update.old_chat_member.status === "kicked" ||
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

  // Catch any unrecognised DM message and show welcome
  bot.on("message", async (ctx: Context, next: NextFunction) => {
    if (ctx.chat?.type !== "private") return next();
    const text = (ctx.message as { text?: string } | undefined)?.text ?? "";
    if (text.startsWith("/")) return next();
    // Only if the message isn't a voice (handled separately)
    if ((ctx.message as { voice?: unknown })?.voice) return next();
    await sendWelcome(ctx);
  });

  // Tutorial callback: voice demo
  bot.on("callback_query:data", async (ctx: Context, next: NextFunction) => {
    const data = ctx.callbackQuery?.data ?? "";

    if (data === CB.TUTORIAL_BACK) {
      await ctx.answerCallbackQuery();
      await ctx.editMessageText(WELCOME_TEXT, {
        parse_mode: "HTML",
        reply_markup: welcomeKeyboard(),
      });
      return;
    }

    if (data === CB.TUTORIAL_VOICE) {
      await ctx.answerCallbackQuery();
      await ctx.editMessageText(VOICE_DEMO, {
        parse_mode: "HTML",
        reply_markup: new InlineKeyboard().text("← Back", CB.TUTORIAL_BACK),
      });
      return;
    }

    return next();
  });
}

export async function registerBotCommands(bot: Bot): Promise<void> {
  await bot.api.setMyCommands([
    { command: "start",        description: "Welcome & tutorial" },
    { command: "help",         description: "Show all commands" },
    { command: "shush",        description: "Send a quick whisper (reply or @mention)" },
    { command: "whispervoice", description: "Send an anonymous voice note (reply in a group)" },
  ]);
}

export { BOT_NAME };
