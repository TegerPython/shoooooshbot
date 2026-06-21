import { Bot, InlineKeyboard } from "grammy";
import { logger } from "../lib/logger";
import {
  saveWhisper,
  getWhisper,
  setGroupMessageId,
  markOpened,
  markBurned,
  startCleanup,
} from "./whisper-store";
import { parseWhisperText, parseWhisperCaption } from "./parser";
import { registerCommands, TUTORIAL } from "./commands";
import type { Message } from "grammy/types";

const OPEN_PREFIX = "open:";
const BURN_PREFIX = "burn:";

function whisperKeyboard(id: string, isVoice: boolean): InlineKeyboard {
  const openLabel = isVoice ? "Listen 🎙️" : "Open Whisper 📖";
  return new InlineKeyboard()
    .text(openLabel, `${OPEN_PREFIX}${id}`)
    .text("Burn 🔥", `${BURN_PREFIX}${id}`);
}

function forLine(names: string[]): string {
  return names.length === 1 ? names[0]! : names.join(", ");
}

function groupCard(type: "text" | "voice", recipientNames: string[]): string {
  const icon = type === "voice" ? "🎙️" : "🔒";
  const label = type === "voice" ? "Voice Whisper" : "Whisper";
  const action = type === "voice" ? "Only they can listen." : "Only they can read this.";
  return (
    `${icon} <b>${label}</b>\n` +
    `<b>For:</b> ${forLine(recipientNames)}\n` +
    `<i>${action}</i>`
  );
}

export function createBot(token: string): Bot {
  const bot = new Bot(token);

  registerCommands(bot);

  // ── TEXT WHISPERS ──────────────────────────────────────────────────────────
  bot.on("message:text", async (ctx) => {
    const msg = ctx.message as Message.TextMessage;
    if (!msg.text || !ctx.me.username) return;
    if (ctx.chat.type === "private") return;

    const parsed = parseWhisperText(msg, ctx.me.username);
    if (!parsed || parsed.recipientIds.length === 0) return;

    const sender = msg.from;
    if (!sender) return;

    const senderName =
      sender.first_name + (sender.last_name ? ` ${sender.last_name}` : "");

    if (!parsed.message) return;

    try { await ctx.deleteMessage(); } catch { /* no admin perms — continue */ }

    const id = saveWhisper({
      type: "text",
      senderId: sender.id,
      senderName,
      recipientIds: parsed.recipientIds,
      recipientUsernames: parsed.recipientUsernames,
      recipientNames: parsed.recipientNames,
      message: parsed.message,
      voiceFileId: "",
      groupId: ctx.chat.id,
    });

    const sent = await ctx.api.sendMessage(
      ctx.chat.id,
      groupCard("text", parsed.recipientNames),
      { parse_mode: "HTML", reply_markup: whisperKeyboard(id, false) },
    );
    setGroupMessageId(id, sent.message_id);
  });

  // ── VOICE WHISPERS ─────────────────────────────────────────────────────────
  bot.on("message:voice", async (ctx) => {
    const msg = ctx.message;
    if (!ctx.me.username) return;
    if (ctx.chat.type === "private") return;

    const parsed = parseWhisperCaption(msg, ctx.me.username);
    if (!parsed || parsed.recipientIds.length === 0) return;

    const sender = msg.from;
    if (!sender) return;

    const senderName =
      sender.first_name + (sender.last_name ? ` ${sender.last_name}` : "");

    try { await ctx.deleteMessage(); } catch { /* no admin perms */ }

    const id = saveWhisper({
      type: "voice",
      senderId: sender.id,
      senderName,
      recipientIds: parsed.recipientIds,
      recipientUsernames: parsed.recipientUsernames,
      recipientNames: parsed.recipientNames,
      message: "",
      voiceFileId: msg.voice.file_id,
      groupId: ctx.chat.id,
    });

    const sent = await ctx.api.sendMessage(
      ctx.chat.id,
      groupCard("voice", parsed.recipientNames),
      { parse_mode: "HTML", reply_markup: whisperKeyboard(id, true) },
    );
    setGroupMessageId(id, sent.message_id);
  });

  // ── CALLBACKS ──────────────────────────────────────────────────────────────
  bot.on("callback_query:data", async (ctx, next) => {
    const data = ctx.callbackQuery.data;
    const isOpen = data.startsWith(OPEN_PREFIX);
    const isBurn = data.startsWith(BURN_PREFIX);

    if (!isOpen && !isBurn) return next();

    const id = isOpen
      ? data.slice(OPEN_PREFIX.length)
      : data.slice(BURN_PREFIX.length);

    const whisper = getWhisper(id);

    if (!whisper) {
      await ctx.answerCallbackQuery({
        text: "⏳ This whisper has expired or no longer exists.",
        show_alert: true,
      });
      return;
    }

    if (whisper.burned) {
      await ctx.answerCallbackQuery({
        text: "🔥 This whisper was already burned.",
        show_alert: true,
      });
      return;
    }

    const clickerId = ctx.from.id;
    const clickerUsername = (ctx.from.username ?? "").toLowerCase();

    const isRecipient =
      whisper.recipientIds.includes(clickerId) ||
      (clickerUsername !== "" && whisper.recipientUsernames.includes(clickerUsername));

    if (!isRecipient) {
      await ctx.answerCallbackQuery({
        text: "🚫 This whisper isn't for you.",
        show_alert: true,
      });
      return;
    }

    // ── BURN ────────────────────────────────────────────────────────────────
    if (isBurn) {
      markBurned(id);
      await ctx.answerCallbackQuery({
        text: "🔥 Whisper burned. It's gone forever.",
        show_alert: true,
      });

      if (whisper.groupMessageId) {
        try {
          await ctx.api.editMessageText(
            whisper.groupId,
            whisper.groupMessageId,
            "🔥 <b>Whisper burned.</b>\n<i>The recipient chose to destroy it — gone forever.</i>",
            { parse_mode: "HTML" },
          );
        } catch { /* message may already be gone */ }
      }
      return;
    }

    // ── OPEN ────────────────────────────────────────────────────────────────
    if (whisper.opened) {
      await ctx.answerCallbackQuery({
        text: whisper.type === "voice"
          ? "🎙️ You already listened to this voice whisper."
          : "📖 You already opened this whisper.",
        show_alert: true,
      });
      return;
    }

    markOpened(id);

    if (whisper.type === "voice") {
      await ctx.answerCallbackQuery({
        text: "🎙️ Voice whisper sent to your DM!",
        show_alert: true,
      });

      try {
        await ctx.api.sendVoice(
          clickerId,
          whisper.voiceFileId,
          {
            caption: `🎙️ <b>Voice whisper from ${whisper.senderName}</b>`,
            parse_mode: "HTML",
          },
        );
      } catch {
        await ctx.answerCallbackQuery({
          text: "⚠️ Couldn't send DM. Start the bot first: send /start to @shoooooshbot",
          show_alert: true,
        });
        markOpened(id);
      }

      if (whisper.groupMessageId) {
        try {
          await ctx.api.editMessageText(
            whisper.groupId,
            whisper.groupMessageId,
            "🎙️ <b>Voice Whisper</b>\n<i>Opened — the recipient listened.</i>",
            { parse_mode: "HTML" },
          );
        } catch { /* ignore */ }
      }
      return;
    }

    // Text whisper
    const message = whisper.message;
    const preview = message.length <= 200 ? message : message.slice(0, 197) + "…";

    await ctx.answerCallbackQuery({
      text: `💬 From ${whisper.senderName}:\n\n${preview}`,
      show_alert: true,
    });

    if (message.length > 200) {
      try {
        await ctx.api.sendMessage(
          clickerId,
          `💬 <b>Full whisper from ${whisper.senderName}:</b>\n\n${message}`,
          { parse_mode: "HTML" },
        );
      } catch { /* user hasn't started bot in DM */ }
    }

    if (whisper.groupMessageId) {
      try {
        await ctx.api.editMessageText(
          whisper.groupId,
          whisper.groupMessageId,
          "📖 <b>Whisper</b>\n<i>Opened — the recipient read it.</i>",
          { parse_mode: "HTML" },
        );
      } catch { /* ignore */ }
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
      allowed_updates: ["message", "callback_query"],
    })
    .catch((err) => {
      logger.error({ err }, "WhisperBot crashed");
    });

  logger.info("WhisperBot polling started");
}
