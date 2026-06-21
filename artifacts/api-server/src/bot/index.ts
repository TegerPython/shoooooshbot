import { Bot, InlineKeyboard } from "grammy";
import { logger } from "../lib/logger";
import {
  saveWhisper,
  getWhisper,
  setGroupMessageId,
  isOpenedBy,
  markOpenedBy,
  allOpened,
  markBurned,
  startCleanup,
} from "./whisper-store";
import { parseWhisperText } from "./parser";
import { registerCommands } from "./commands";
import { setPending, getPending, clearPending } from "./pending-voice";
import type { Context, NextFunction } from "grammy";
import type { Message } from "grammy/types";

const OPEN_PREFIX = "open:";
const BURN_PREFIX = "burn:";

function whisperKeyboard(id: string, multi: boolean): InlineKeyboard {
  const kb = new InlineKeyboard().text("Open 📖", `${OPEN_PREFIX}${id}`);
  if (!multi) kb.text("Burn 🔥", `${BURN_PREFIX}${id}`);
  return kb;
}

function groupCard(recipientNames: string[]): string {
  const forLine = recipientNames.join(", ");
  return `🔒 <b>Whisper</b>\n<b>For:</b> ${forLine}\n<i>Only they can read this.</i>`;
}

export function createBot(token: string): Bot {
  const bot = new Bot(token);

  // Commands registered first so they're always reachable
  registerCommands(bot);

  // ── /whispervoice (group reply → bot DMs sender for voice) ─────────────────
  bot.command("whispervoice", async (ctx: Context) => {
    if (ctx.chat?.type === "private") return;

    const msg = ctx.message;
    const replyTo = msg?.reply_to_message;
    const target = replyTo?.from;

    if (!target || target.is_bot) {
      try { await ctx.reply("↩️ Reply to someone's message first, then use /whispervoice"); } catch { /* ignore */ }
      return;
    }

    const sender = ctx.from;
    if (!sender) return;

    try { await ctx.deleteMessage(); } catch { /* no perms */ }

    const targetName = target.first_name + (target.last_name ? ` ${target.last_name}` : "");

    setPending(sender.id, {
      targetId: target.id,
      targetName,
      groupId: ctx.chat!.id,
    });

    try {
      await ctx.api.sendMessage(
        sender.id,
        `🎙️ Send me a voice note — I'll relay it to <b>${targetName}</b> anonymously.\n\n<i>You have 2 minutes.</i>`,
        { parse_mode: "HTML" },
      );
    } catch {
      // User hasn't started DM with bot yet
      await ctx.api.sendMessage(
        ctx.chat!.id,
        `⚠️ ${sender.first_name}, start the bot in DM first: tap @${ctx.me.username} → Start`,
      );
    }
  });

  // ── TEXT WHISPERS ──────────────────────────────────────────────────────────
  // IMPORTANT: must call next() on early returns so bot.command() handlers
  // registered after this are still reachable for non-whisper text messages.
  bot.on("message:text", async (ctx: Context, next: NextFunction) => {
    const msg = ctx.message as Message.TextMessage | undefined;
    if (!msg?.text || !ctx.me?.username || ctx.chat?.type === "private") {
      return next();
    }

    const parsed = parseWhisperText(msg, ctx.me.username);
    if (!parsed || parsed.recipientIds.length === 0 || !parsed.message) {
      return next();
    }

    const sender = msg.from;
    if (!sender) return next();

    const senderName = sender.first_name + (sender.last_name ? ` ${sender.last_name}` : "");

    try { await ctx.deleteMessage(); } catch { /* no perms */ }

    const multi = parsed.recipientIds.length > 1;
    const id = saveWhisper({
      type: "text",
      senderId: sender.id,
      senderName,
      recipientIds: parsed.recipientIds,
      recipientUsernames: parsed.recipientUsernames,
      recipientNames: parsed.recipientNames,
      message: parsed.message,
      voiceFileId: "",
      groupId: ctx.chat!.id,
    });

    const sent = await ctx.api.sendMessage(
      ctx.chat!.id,
      groupCard(parsed.recipientNames),
      { parse_mode: "HTML", reply_markup: whisperKeyboard(id, multi) },
    );
    setGroupMessageId(id, sent.message_id);
  });

  // ── VOICE NOTE IN DM (relay pending voice whisper) ─────────────────────────
  bot.on("message:voice", async (ctx: Context) => {
    if (ctx.chat?.type !== "private") return;

    const sender = ctx.from;
    if (!sender) return;

    const pending = getPending(sender.id);
    if (!pending) {
      await ctx.reply(
        "No active voice whisper.\n\nIn a group, reply to someone's message and use /whispervoice first.",
      );
      return;
    }

    clearPending(sender.id);

    const fileId = (ctx.message as Message.VoiceMessage).voice.file_id;

    try {
      await ctx.api.sendVoice(
        pending.targetId,
        fileId,
        { caption: "🎙️ <b>Anonymous voice message</b>", parse_mode: "HTML" },
      );
      await ctx.reply("✅ Delivered.");
    } catch {
      await ctx.reply("⚠️ Couldn't reach them — they may need to start the bot in DM first.");
    }
  });

  // ── CALLBACKS ──────────────────────────────────────────────────────────────
  bot.on("callback_query:data", async (ctx: Context, next: NextFunction) => {
    const data = ctx.callbackQuery?.data ?? "";
    const isOpen = data.startsWith(OPEN_PREFIX);
    const isBurn = data.startsWith(BURN_PREFIX);
    if (!isOpen && !isBurn) return next();

    const id = isOpen ? data.slice(OPEN_PREFIX.length) : data.slice(BURN_PREFIX.length);
    const whisper = getWhisper(id);

    if (!whisper) {
      await ctx.answerCallbackQuery({ text: "⏳ Expired.", show_alert: true });
      return;
    }

    if (whisper.burned) {
      await ctx.answerCallbackQuery({ text: "🔥 Already burned.", show_alert: true });
      return;
    }

    const clickerId = ctx.from!.id;
    const clickerUsername = (ctx.from?.username ?? "").toLowerCase();

    const verifiedById = whisper.recipientIds.includes(clickerId);
    const verifiedByUsername =
      !verifiedById &&
      clickerUsername !== "" &&
      whisper.recipientUsernames.includes(clickerUsername);
    const isRecipient = verifiedById || verifiedByUsername;

    if (!isRecipient) {
      await ctx.answerCallbackQuery({ text: "🚫 Not for you.", show_alert: true });
      return;
    }

    // ── BURN ──────────────────────────────────────────────────────────────────
    if (isBurn) {
      markBurned(id);
      await ctx.answerCallbackQuery({ text: "🔥 Message burnt.", show_alert: false });

      if (whisper.groupMessageId) {
        try {
          await ctx.api.editMessageText(
            whisper.groupId,
            whisper.groupMessageId,
            "🔥 <b>Whisper burnt.</b>",
            { parse_mode: "HTML" },
          );
        } catch { /* ignore */ }
      }
      return;
    }

    // ── OPEN ──────────────────────────────────────────────────────────────────
    if (isOpenedBy(whisper, clickerId, clickerUsername)) {
      await ctx.answerCallbackQuery({ text: "📖 Already opened.", show_alert: false });
      return;
    }

    markOpenedBy(whisper, clickerId, clickerUsername, verifiedById);

    const message = whisper.message;
    const preview = message.length <= 200 ? message : message.slice(0, 197) + "…";

    await ctx.answerCallbackQuery({ text: `💬 ${preview}`, show_alert: true });

    if (message.length > 200) {
      try {
        await ctx.api.sendMessage(clickerId, message);
      } catch { /* DM not open */ }
    }

    // Only update group card once ALL recipients have opened
    if (allOpened(whisper) && whisper.groupMessageId) {
      try {
        await ctx.api.editMessageText(
          whisper.groupId,
          whisper.groupMessageId,
          "📖 <b>Whisper opened.</b>",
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
