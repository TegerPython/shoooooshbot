import { Bot, InlineKeyboard } from "grammy";
import { logger } from "../lib/logger";
import { saveWhisper, getWhisper, startCleanup } from "./whisper-store";
import { parseWhisper } from "./parser";
import type { Message } from "grammy/types";

const CALLBACK_PREFIX = "w:";

export function createBot(token: string): Bot {
  const bot = new Bot(token);

  bot.on("message:text", async (ctx) => {
    const msg = ctx.message as Message.TextMessage;
    if (!msg.text || !ctx.me.username) return;

    const parsed = parseWhisper(msg, ctx.me.username);
    if (!parsed) return;

    const sender = msg.from;
    if (!sender) return;

    const groupId = msg.chat.id;
    const senderName =
      sender.first_name + (sender.last_name ? ` ${sender.last_name}` : "");

    const recipientIds = parsed.recipientIds;
    const recipientUsernames = parsed.recipientUsernames;
    const recipientNames = parsed.recipientNames;

    try {
      await ctx.deleteMessage();
    } catch {
      // Bot lacks delete permission — whisper card still works
    }

    const whisperId = saveWhisper({
      senderId: sender.id,
      senderName,
      recipientIds,
      recipientUsernames,
      recipientNames,
      message: parsed.message,
      groupId,
    });

    const forLine =
      recipientNames.length === 1
        ? recipientNames[0]
        : recipientNames.join(", ");

    const publicText =
      `🔒 <b>Whisper</b>\n` +
      `<b>For:</b> ${forLine}\n` +
      `<i>Only ${recipientNames.length === 1 ? "they" : "they"} can read this.</i>`;

    const keyboard = new InlineKeyboard().text(
      "Open Whisper 🔒",
      `${CALLBACK_PREFIX}${whisperId}`,
    );

    await ctx.api.sendMessage(groupId, publicText, {
      parse_mode: "HTML",
      reply_markup: keyboard,
    });
  });

  bot.on("callback_query:data", async (ctx) => {
    const data = ctx.callbackQuery.data;
    if (!data.startsWith(CALLBACK_PREFIX)) return;

    const whisperId = data.slice(CALLBACK_PREFIX.length);
    const whisper = getWhisper(whisperId);

    if (!whisper) {
      await ctx.answerCallbackQuery({
        text: "⏳ This whisper has expired or no longer exists.",
        show_alert: true,
      });
      return;
    }

    const clickerId = ctx.from.id;
    const clickerUsername = (ctx.from.username ?? "").toLowerCase();

    const isRecipient =
      whisper.recipientIds.includes(clickerId) ||
      (clickerUsername !== "" &&
        whisper.recipientUsernames.includes(clickerUsername));

    if (!isRecipient) {
      await ctx.answerCallbackQuery({
        text: "🚫 This whisper isn't for you.",
        show_alert: true,
      });
      return;
    }

    if (whisper.message.length <= 200) {
      await ctx.answerCallbackQuery({
        text: `💬 From ${whisper.senderName}:\n\n${whisper.message}`,
        show_alert: true,
      });
      return;
    }

    const preview = whisper.message.slice(0, 197) + "…";
    await ctx.answerCallbackQuery({
      text: `💬 From ${whisper.senderName}:\n\n${preview}\n\n(Full message sent to your DM)`,
      show_alert: true,
    });

    try {
      await ctx.api.sendMessage(
        clickerId,
        `💬 <b>Full whisper from ${whisper.senderName}:</b>\n\n${whisper.message}`,
        { parse_mode: "HTML" },
      );
    } catch {
      // User hasn't started the bot in DM yet — popup preview still shown
    }
  });

  bot.catch((err) => {
    logger.error({ err: err.error }, "Bot error");
  });

  return bot;
}

export function startBot(token: string): void {
  const bot = createBot(token);
  startCleanup();

  bot
    .start({
      onStart(info) {
        logger.info({ username: info.username }, "WhisperBot started");
      },
    })
    .catch((err) => {
      logger.error({ err }, "WhisperBot crashed");
    });

  logger.info("WhisperBot polling started");
}
