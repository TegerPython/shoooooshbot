import { Bot, InlineKeyboard } from "grammy";
import { logger } from "../lib/logger";
import {
  saveWhisper,
  getWhisper,
  setGroupMessageId,
  isOpenedBy,
  markOpenedBy,
  allOpened,
  getOpenedNames,
  markBurned,
  startCleanup,
} from "./whisper-store";
import { parseWhisperText } from "./parser";
import { registerCommands, registerBotCommands } from "./commands";
import { setPending, getPending, clearPending } from "./pending-voice";
import type { Context, NextFunction } from "grammy";
import type { Message } from "grammy/types";

const OPEN_PREFIX = "open:";
const BURN_PREFIX = "burn:";

// ── Card builders ───────────────────────────────────────────────────────────

function whisperKeyboard(id: string, multi: boolean): InlineKeyboard {
  const kb = new InlineKeyboard().text("Open 📖", `${OPEN_PREFIX}${id}`);
  if (!multi) kb.text("Burn 🔥", `${BURN_PREFIX}${id}`);
  return kb;
}

function cardUnread(recipientNames: string[]): string {
  return `🔒 Whisper\n<b>For:</b> ${recipientNames.join(", ")}`;
}

function cardPartialRead(recipientNames: string[], openedNames: string[]): string {
  return (
    `🔒 Whisper\n<b>For:</b> ${recipientNames.join(", ")}\n` +
    `<i>Read by: ${openedNames.join(", ")}</i>`
  );
}

const CARD_READ    = "📖 Whisper read";
const CARD_BURNT   = "🔥 Whisper burnt";

// ── Helpers ─────────────────────────────────────────────────────────────────

function parseShushArgs(
  text: string,
  replyFrom: Message["from"] | undefined,
): { recipientId: number; recipientUsername: string; recipientName: string; message: string } | null {
  const body = text.replace(/^\/shush(@\S+)?/, "").trim();
  if (!body) return null;

  if (replyFrom) {
    const name = replyFrom.first_name + (replyFrom.last_name ? ` ${replyFrom.last_name}` : "");
    return {
      recipientId: replyFrom.id,
      recipientUsername: replyFrom.username?.toLowerCase() ?? "",
      recipientName: name,
      message: body,
    };
  }

  const m = body.match(/^@(\S+)\s+([\s\S]+)$/);
  if (!m) return null;
  return { recipientId: -1, recipientUsername: m[1]!.toLowerCase(), recipientName: `@${m[1]}`, message: m[2]! };
}

async function editCard(
  ctx: Context,
  groupId: number,
  messageId: number,
  text: string,
  keyboard?: InlineKeyboard,
): Promise<void> {
  try {
    await ctx.api.editMessageText(groupId, messageId, text, {
      parse_mode: "HTML",
      ...(keyboard ? { reply_markup: keyboard } : {}),
    });
  } catch { /* message may already be in final state */ }
}

// ── Bot factory ─────────────────────────────────────────────────────────────

export function createBot(token: string): Bot {
  const bot = new Bot(token);

  registerCommands(bot);

  // ── /shush ─────────────────────────────────────────────────────────────────
  bot.command("shush", async (ctx: Context, next: NextFunction) => {
    if (ctx.chat?.type === "private") return next();

    const msg = ctx.message;
    const text = (msg as Message.TextMessage | undefined)?.text ?? "";
    const args = parseShushArgs(text, msg?.reply_to_message?.from);

    if (!args) {
      await ctx.reply(
        "Usage: reply to a message → /shush your message\nor: /shush @username your message",
        { reply_to_message_id: msg?.message_id },
      );
      return;
    }

    const sender = ctx.from;
    if (!sender) return;
    const senderName = sender.first_name + (sender.last_name ? ` ${sender.last_name}` : "");

    try { await ctx.deleteMessage(); } catch { /* no perms */ }

    const id = saveWhisper({
      type: "text",
      senderId: sender.id,
      senderName,
      recipientIds: [args.recipientId],
      recipientUsernames: [args.recipientUsername],
      recipientNames: [args.recipientName],
      message: args.message,
      voiceFileId: "",
      groupId: ctx.chat!.id,
    });

    const sent = await ctx.api.sendMessage(
      ctx.chat!.id,
      cardUnread([args.recipientName]),
      { parse_mode: "HTML", reply_markup: whisperKeyboard(id, false) },
    );
    setGroupMessageId(id, sent.message_id);
  });

  // ── /whispervoice ──────────────────────────────────────────────────────────
  bot.command("whispervoice", async (ctx: Context, next: NextFunction) => {
    if (ctx.chat?.type === "private") return next();

    const msg = ctx.message;
    const target = msg?.reply_to_message?.from;

    if (!target || target.is_bot) {
      await ctx.reply("↩️ Reply to a message first");
      return;
    }

    const sender = ctx.from;
    if (!sender) return;

    try { await ctx.deleteMessage(); } catch { /* no perms */ }

    const targetName = target.first_name + (target.last_name ? ` ${target.last_name}` : "");
    const groupId = ctx.chat!.id;

    setPending(sender.id, { targetId: target.id, targetName, groupId });

    let dmSent = false;
    try {
      await ctx.api.sendMessage(
        sender.id,
        `🎙 Send me a voice note — I'll relay it to <b>${targetName}</b>.\n\n<i>You have 2 minutes.</i>`,
        { parse_mode: "HTML" },
      );
      dmSent = true;
    } catch { /* user hasn't started bot */ }

    if (dmSent) {
      const notice = await ctx.api.sendMessage(groupId, `📱 ${sender.first_name} check DM`);
      setTimeout(async () => {
        try { await ctx.api.deleteMessage(groupId, notice.message_id); } catch { /* ignore */ }
      }, 5000);
    } else {
      await ctx.api.sendMessage(
        groupId,
        `⚠️ ${sender.first_name}, start the bot in DM first — tap @${ctx.me.username} → Start`,
      );
    }
  });

  // ── Text whispers ──────────────────────────────────────────────────────────
  bot.on("message:text", async (ctx: Context, next: NextFunction) => {
    const msg = ctx.message as Message.TextMessage | undefined;
    if (!msg?.text || !ctx.me?.username || ctx.chat?.type === "private") return next();

    const parsed = parseWhisperText(msg, ctx.me.username);
    if (!parsed || parsed.recipientIds.length === 0 || !parsed.message) return next();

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
      cardUnread(parsed.recipientNames),
      { parse_mode: "HTML", reply_markup: whisperKeyboard(id, multi) },
    );
    setGroupMessageId(id, sent.message_id);
  });

  // ── Voice note in DM (relay) ───────────────────────────────────────────────
  bot.on("message:voice", async (ctx: Context, next: NextFunction) => {
    if (ctx.chat?.type !== "private") return next();

    const sender = ctx.from;
    if (!sender) return;

    const pending = getPending(sender.id);
    if (!pending) {
      await ctx.reply("No active voice whisper.\n\nIn a group, reply to someone's message and use /whispervoice first.");
      return;
    }

    clearPending(sender.id);

    const fileId = (ctx.message as Message.VoiceMessage).voice.file_id;
    const senderName = sender.first_name + (sender.last_name ? ` ${sender.last_name}` : "");

    try {
      await ctx.api.sendVoice(
        pending.targetId,
        fileId,
        { caption: `🎙 <b>Voice message from ${senderName}</b>`, parse_mode: "HTML" },
      );
      await ctx.reply("✅ Delivered.");
    } catch {
      await ctx.reply("⚠️ Can't reach them.\nThey need to start the bot in DM first.");
    }
  });

  // ── Callbacks ──────────────────────────────────────────────────────────────
  bot.on("callback_query:data", async (ctx: Context, next: NextFunction) => {
    const data = ctx.callbackQuery?.data ?? "";
    const isOpen = data.startsWith(OPEN_PREFIX);
    const isBurn = data.startsWith(BURN_PREFIX);
    if (!isOpen && !isBurn) return next();

    const id = isOpen ? data.slice(OPEN_PREFIX.length) : data.slice(BURN_PREFIX.length);
    const whisper = getWhisper(id);

    if (!whisper) {
      await ctx.answerCallbackQuery({ text: "⏳ Whisper expired.", show_alert: true });
      return;
    }
    if (whisper.burned) {
      await ctx.answerCallbackQuery({ text: "🔥 Whisper burnt.", show_alert: false });
      return;
    }

    const clickerId = ctx.from!.id;
    const clickerUsername = (ctx.from?.username ?? "").toLowerCase();
    const verifiedById = whisper.recipientIds.includes(clickerId);
    const verifiedByUsername =
      !verifiedById && clickerUsername !== "" && whisper.recipientUsernames.includes(clickerUsername);

    if (!verifiedById && !verifiedByUsername) {
      await ctx.answerCallbackQuery({ text: "🚫 Not for you.", show_alert: true });
      return;
    }

    // ── Burn ────────────────────────────────────────────────────────────────
    if (isBurn) {
      markBurned(id);
      await ctx.answerCallbackQuery({ text: "🔥 Whisper burnt.", show_alert: false });
      if (whisper.groupMessageId) {
        await editCard(ctx, whisper.groupId, whisper.groupMessageId, CARD_BURNT);
      }
      return;
    }

    // ── Open ─────────────────────────────────────────────────────────────────
    if (isOpenedBy(whisper, clickerId, clickerUsername)) {
      await ctx.answerCallbackQuery({ text: "📖 Already opened.", show_alert: false });
      return;
    }

    markOpenedBy(whisper, clickerId, clickerUsername, verifiedById);

    const message = whisper.message;
    const preview = message.length <= 200 ? message : message.slice(0, 197) + "…";
    await ctx.answerCallbackQuery({ text: `💬 ${preview}`, show_alert: true });

    if (message.length > 200) {
      try { await ctx.api.sendMessage(clickerId, message); } catch { /* DM not open */ }
    }

    // Update group card
    if (whisper.groupMessageId) {
      const multi = whisper.recipientIds.length > 1;

      if (allOpened(whisper)) {
        await editCard(ctx, whisper.groupId, whisper.groupMessageId, CARD_READ);
      } else if (multi) {
        // Show partial read status with names, keep Open button active
        const openedNames = getOpenedNames(whisper);
        await editCard(
          ctx,
          whisper.groupId,
          whisper.groupMessageId,
          cardPartialRead(whisper.recipientNames, openedNames),
          whisperKeyboard(id, true),
        );
      } else {
        // Single recipient — mark as read immediately
        await editCard(ctx, whisper.groupId, whisper.groupMessageId, CARD_READ);
      }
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
      onStart: async (info) => {
        logger.info({ username: info.username }, "WhisperBot started");
        try {
          await registerBotCommands(bot);
          logger.info("Bot commands registered");
        } catch (err) {
          logger.warn({ err }, "Could not register bot commands");
        }
      },
      allowed_updates: ["message", "callback_query", "my_chat_member"],
    })
    .catch((err) => {
      logger.error({ err }, "WhisperBot crashed");
    });

  logger.info("WhisperBot polling started");
}
