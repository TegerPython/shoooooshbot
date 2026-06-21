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
import { registerCommands, registerBotCommands } from "./commands";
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
  return `🔒 <b>Whisper</b>\n<b>For:</b> ${recipientNames.join(", ")}\n<i>Only they can read this.</i>`;
}

function parseShushArgs(
  text: string,
  replyFrom: Message["from"] | undefined,
): { recipientId: number; recipientUsername: string; recipientName: string; message: string } | null {
  // /shush message (reply-based) or /shush @username message
  const body = text.replace(/^\/shush(@\S+)?/, "").trim();
  if (!body) return null;

  if (replyFrom) {
    const name = replyFrom.first_name + (replyFrom.last_name ? ` ${replyFrom.last_name}` : "");
    return { recipientId: replyFrom.id, recipientUsername: replyFrom.username?.toLowerCase() ?? "", recipientName: name, message: body };
  }

  const mentionMatch = body.match(/^@(\S+)\s+([\s\S]+)$/);
  if (!mentionMatch) return null;
  const [, username, message] = mentionMatch;
  return { recipientId: -1, recipientUsername: username!.toLowerCase(), recipientName: `@${username}`, message: message! };
}

export function createBot(token: string): Bot {
  const bot = new Bot(token);

  registerCommands(bot);

  // ── /shush COMMAND ─────────────────────────────────────────────────────────
  bot.command("shush", async (ctx: Context, next: NextFunction) => {
    if (ctx.chat?.type === "private") return next();

    const msg = ctx.message;
    const text = (msg as Message.TextMessage | undefined)?.text ?? "";
    const args = parseShushArgs(text, msg?.reply_to_message?.from);

    if (!args) {
      await ctx.reply(
        "Usage: reply to a message and type /shush your message\nor: /shush @username your message",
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
      groupCard([args.recipientName]),
      { parse_mode: "HTML", reply_markup: whisperKeyboard(id, false) },
    );
    setGroupMessageId(id, sent.message_id);
  });

  // ── /whispervoice COMMAND ──────────────────────────────────────────────────
  bot.command("whispervoice", async (ctx: Context, next: NextFunction) => {
    if (ctx.chat?.type === "private") return next();

    const msg = ctx.message;
    const replyTo = msg?.reply_to_message;
    const target = replyTo?.from;

    if (!target || target.is_bot) {
      await ctx.reply("↩️ Reply to someone's message first, then use /whispervoice");
      return;
    }

    const sender = ctx.from;
    if (!sender) return;

    try { await ctx.deleteMessage(); } catch { /* no perms */ }

    const targetName = target.first_name + (target.last_name ? ` ${target.last_name}` : "");
    const groupId = ctx.chat!.id;
    const senderFirstName = sender.first_name;

    setPending(sender.id, { targetId: target.id, targetName, groupId });

    let dmSent = false;
    try {
      await ctx.api.sendMessage(
        sender.id,
        `🎙️ Send me a voice note — I'll relay it to <b>${targetName}</b>.\n\n<i>You have 2 minutes.</i>`,
        { parse_mode: "HTML" },
      );
      dmSent = true;
    } catch {
      // User hasn't started bot in DM
    }

    if (dmSent) {
      // Notify group briefly
      const notice = await ctx.api.sendMessage(
        groupId,
        `📱 ${senderFirstName}, check your DM.`,
      );
      // Delete notice after 5 seconds
      setTimeout(async () => {
        try { await ctx.api.deleteMessage(groupId, notice.message_id); } catch { /* ignore */ }
      }, 5000);
    } else {
      await ctx.api.sendMessage(
        groupId,
        `⚠️ ${senderFirstName}, start the bot in DM first — tap @${ctx.me.username} → Start`,
      );
    }
  });

  // ── TEXT WHISPERS ──────────────────────────────────────────────────────────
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
      groupCard(parsed.recipientNames),
      { parse_mode: "HTML", reply_markup: whisperKeyboard(id, multi) },
    );
    setGroupMessageId(id, sent.message_id);
  });

  // ── VOICE IN DM (relay pending voice whisper) ──────────────────────────────
  bot.on("message:voice", async (ctx: Context, next: NextFunction) => {
    if (ctx.chat?.type !== "private") return next();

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
    const senderName = sender.first_name + (sender.last_name ? ` ${sender.last_name}` : "");

    try {
      await ctx.api.sendVoice(
        pending.targetId,
        fileId,
        { caption: `🎙️ <b>Voice message from ${senderName}</b>`, parse_mode: "HTML" },
      );
      await ctx.reply("✅ Delivered.");
    } catch {
      await ctx.reply("⚠️ Couldn't reach them — they need to start the bot in DM first.");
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
      !verifiedById && clickerUsername !== "" && whisper.recipientUsernames.includes(clickerUsername);

    if (!verifiedById && !verifiedByUsername) {
      await ctx.answerCallbackQuery({ text: "🚫 Not for you.", show_alert: true });
      return;
    }

    // ── BURN ────────────────────────────────────────────────────────────────
    if (isBurn) {
      markBurned(id);
      await ctx.answerCallbackQuery({ text: "🔥 Message burnt.", show_alert: false });
      if (whisper.groupMessageId) {
        try {
          await ctx.api.editMessageText(whisper.groupId, whisper.groupMessageId, "🔥 <b>Whisper burnt.</b>", { parse_mode: "HTML" });
        } catch { /* ignore */ }
      }
      return;
    }

    // ── OPEN ─────────────────────────────────────────────────────────────────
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

    if (allOpened(whisper) && whisper.groupMessageId) {
      try {
        await ctx.api.editMessageText(whisper.groupId, whisper.groupMessageId, "📖 <b>Whisper opened.</b>", { parse_mode: "HTML" });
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
