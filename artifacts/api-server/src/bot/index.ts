import { Bot, InlineKeyboard } from "grammy";
import { logger } from "../lib/logger";
import {
  saveWhisper,
  getWhisper,
  setGroupMessageId,
  isRecipient,
  isOpenedBy,
  markOpenedBy,
  allOpened,
  markBurned,
  startCleanup,
} from "./whisper-store";
import type { Whisper } from "./whisper-store";
import { parseWhisperText, parseShushCommand } from "./parser";
import { registerCommands, registerBotCommands } from "./commands";
import { setPending, getPending, clearPending } from "./pending-voice";
import type { Context, NextFunction } from "grammy";
import type { Message, MessageEntity } from "grammy/types";

const OPEN_PREFIX = "open:";
const BURN_PREFIX = "burn:";

// ── Text helpers ──────────────────────────────────────────────────────────────

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** Returns an HTML-linked name using Telegram user ID when available, @username link as fallback. */
function linkName(name: string, id: number, username?: string): string {
  if (id > 0) return `<a href="tg://user?id=${id}">${esc(name)}</a>`;
  if (username) return `<a href="https://t.me/${username}">${esc(name)}</a>`;
  return esc(name);
}

/** Linked comma-separated list of everyone who has opened this whisper. */
function linkedOpeners(whisper: Whisper): string {
  return whisper.openers
    .map((o) => linkName(o.name, o.id, o.username))
    .join(", ");
}

/** Linked "For:" label — linked recipient names, or "everyone". */
function forLabel(whisper: Whisper): string {
  if (whisper.anyoneCanOpen) return "everyone";
  return whisper.recipientIds
    .map((id, i) => linkName(
      whisper.recipientNames[i] ?? "",
      id,
      whisper.recipientUsernames[i] ?? "",
    ))
    .join(", ");
}

// ── Card builders ─────────────────────────────────────────────────────────────

function whisperKeyboard(id: string, hideBurn: boolean): InlineKeyboard {
  const kb = new InlineKeyboard().text("Open 📖", `${OPEN_PREFIX}${id}`);
  if (!hideBurn) kb.text("Burn 🔥", `${BURN_PREFIX}${id}`);
  return kb;
}

function cardUnread(whisper: Whisper): string {
  return `🔒 Whisper\n<b>For:</b> ${forLabel(whisper)}`;
}

function cardPartialRead(whisper: Whisper): string {
  return `🔒 Whisper\n<b>For:</b> ${forLabel(whisper)}\n<i>Read by: ${linkedOpeners(whisper)}</i>`;
}

// ── Edit group card ───────────────────────────────────────────────────────────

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
  } catch { /* already in final state or deleted */ }
}

// ── Misc ──────────────────────────────────────────────────────────────────────

function fullName(from: { first_name: string; last_name?: string }): string {
  return from.last_name ? `${from.first_name} ${from.last_name}` : from.first_name;
}

// ── Bot factory ───────────────────────────────────────────────────────────────

export function createBot(token: string): Bot {
  const bot = new Bot(token);

  registerCommands(bot);

  // ── /shush ─────────────────────────────────────────────────────────────────
  bot.command("shush", async (ctx: Context, next: NextFunction) => {
    if (ctx.chat?.type === "private") return next();

    const msg = ctx.message as (Message.TextMessage & { entities?: MessageEntity[] }) | undefined;
    if (!msg) return;

    const from = ctx.from;
    if (!from) return;

    const parsed = parseShushCommand(
      msg.text,
      msg.entities ?? [],
      msg.reply_to_message?.from as Parameters<typeof parseShushCommand>[2],
    );

    if (!parsed.message) {
      await ctx.reply(
        "Usage: reply to a message → /shush your message\nor: /shush @username your message",
        { reply_to_message_id: msg.message_id },
      );
      return;
    }

    try { await ctx.deleteMessage(); } catch { /* no perms */ }

    const multi = parsed.recipientIds.length > 1;
    const hideBurn = multi && !parsed.anyoneCanOpen;
    const senderName = fullName(from);

    const id = saveWhisper({
      type: "text",
      senderId: from.id,
      senderName,
      recipientIds: parsed.recipientIds,
      recipientUsernames: parsed.recipientUsernames,
      recipientNames: parsed.recipientNames,
      anyoneCanOpen: parsed.anyoneCanOpen,
      message: parsed.message,
      voiceFileId: "",
      groupId: ctx.chat!.id,
    });

    const whisper = getWhisper(id)!;
    const sent = await ctx.api.sendMessage(
      ctx.chat!.id,
      cardUnread(whisper),
      { parse_mode: "HTML", reply_markup: whisperKeyboard(id, hideBurn) },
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

    const from = ctx.from;
    if (!from) return;

    try { await ctx.deleteMessage(); } catch { /* no perms */ }

    const targetName = fullName(target);
    const targetUsername = target.username ?? "";
    const groupId = ctx.chat!.id;

    setPending(from.id, { targetId: target.id, targetName, groupId });

    let dmSent = false;
    try {
      await ctx.api.sendMessage(
        from.id,
        `🎙 Send me a voice note — I'll relay it to <b>${esc(targetName)}</b>.\n\n<i>You have 2 minutes.</i>`,
        { parse_mode: "HTML" },
      );
      dmSent = true;
    } catch { /* user hasn't started bot */ }

    if (dmSent) {
      const notice = await ctx.api.sendMessage(groupId, `📱 ${from.first_name} check DM`);
      setTimeout(async () => {
        try { await ctx.api.deleteMessage(groupId, notice.message_id); } catch { /* ignore */ }
      }, 5000);
    } else {
      await ctx.api.sendMessage(
        groupId,
        `⚠️ ${from.first_name}, start the bot in DM first — tap @${ctx.me.username} → Start`,
      );
    }
  });

  // ── @mention text whispers ─────────────────────────────────────────────────
  bot.on("message:text", async (ctx: Context, next: NextFunction) => {
    const msg = ctx.message as Message.TextMessage | undefined;
    if (!msg?.text || !ctx.me?.username || ctx.chat?.type === "private") return next();

    const parsed = parseWhisperText(msg, ctx.me.username);
    if (!parsed || !parsed.message) return next();
    if (!parsed.anyoneCanOpen && parsed.recipientIds.length === 0) return next();

    const from = msg.from;
    if (!from) return next();

    try { await ctx.deleteMessage(); } catch { /* no perms */ }

    const multi = parsed.recipientIds.length > 1;
    const hideBurn = multi && !parsed.anyoneCanOpen;

    const id = saveWhisper({
      type: "text",
      senderId: from.id,
      senderName: fullName(from),
      recipientIds: parsed.recipientIds,
      recipientUsernames: parsed.recipientUsernames,
      recipientNames: parsed.recipientNames,
      anyoneCanOpen: parsed.anyoneCanOpen,
      message: parsed.message,
      voiceFileId: "",
      groupId: ctx.chat!.id,
    });

    const whisper = getWhisper(id)!;
    const sent = await ctx.api.sendMessage(
      ctx.chat!.id,
      cardUnread(whisper),
      { parse_mode: "HTML", reply_markup: whisperKeyboard(id, hideBurn) },
    );
    setGroupMessageId(id, sent.message_id);
  });

  // ── Voice note in DM (relay) ───────────────────────────────────────────────
  bot.on("message:voice", async (ctx: Context, next: NextFunction) => {
    if (ctx.chat?.type !== "private") return next();

    const from = ctx.from;
    if (!from) return;

    const pending = getPending(from.id);
    if (!pending) {
      await ctx.reply(
        "No active voice whisper.\n\nIn a group, swipe-reply to someone's message and use /whispervoice first.",
      );
      return;
    }

    clearPending(from.id);

    const fileId = (ctx.message as Message.VoiceMessage).voice.file_id;
    const senderName = fullName(from);
    const senderUsername = from.username ?? "";

    try {
      await ctx.api.sendVoice(
        pending.targetId,
        fileId,
        { caption: `🎙 <b>Voice message from ${esc(senderName)}</b>`, parse_mode: "HTML" },
      );
      await ctx.reply("✅ Delivered.");

      // Notify group that target received a voice whisper
      try {
        await ctx.api.sendMessage(
          pending.groupId,
          `🎙 ${linkName(pending.targetName, pending.targetId)}, you have a voice whisper from ${linkName(senderName, from.id, senderUsername)} — check your DM with the bot.`,
          { parse_mode: "HTML" },
        );
      } catch { /* best-effort */ }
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

    const clicker = ctx.from!;
    const clickerId = clicker.id;
    const clickerUsername = (clicker.username ?? "").toLowerCase();
    const clickerName = fullName(clicker);

    const { yes: canAccess, byId } = isRecipient(whisper, clickerId, clickerUsername);

    if (!canAccess) {
      await ctx.answerCallbackQuery({ text: "🚫 Not for you.", show_alert: true });
      return;
    }

    // ── Burn ─────────────────────────────────────────────────────────────────
    if (isBurn) {
      markBurned(id);
      await ctx.answerCallbackQuery({ text: "🔥 Whisper burnt.", show_alert: false });
      if (whisper.groupMessageId) {
        await editCard(
          ctx,
          whisper.groupId,
          whisper.groupMessageId,
          `${linkName(clickerName, clickerId, clickerUsername)} burnt this whisper 🔥`,
        );
      }
      return;
    }

    // ── Open ──────────────────────────────────────────────────────────────────
    if (isOpenedBy(whisper, clickerId, clickerUsername)) {
      await ctx.answerCallbackQuery({ text: "📖 Already opened.", show_alert: false });
      return;
    }

    markOpenedBy(whisper, clickerId, clickerUsername, clickerName, byId);

    const message = whisper.message;
    const preview = message.length <= 200 ? message : message.slice(0, 197) + "…";
    await ctx.answerCallbackQuery({ text: `💬 ${preview}`, show_alert: true });

    if (message.length > 200) {
      try { await ctx.api.sendMessage(clickerId, message); } catch { /* DM not open */ }
    }

    // ── Update group card ─────────────────────────────────────────────────────
    if (!whisper.groupMessageId) return;

    const multi = whisper.recipientIds.length > 1;
    const hideBurn = multi && !whisper.anyoneCanOpen;

    if (whisper.anyoneCanOpen) {
      // Anyone-whisper: stays open, accumulates readers
      await editCard(
        ctx,
        whisper.groupId,
        whisper.groupMessageId,
        cardPartialRead(whisper),
        whisperKeyboard(id, false),
      );
    } else if (allOpened(whisper)) {
      // All named recipients have read it
      const finalText = multi
        ? `📖 Whisper read\n<i>Read by: ${linkedOpeners(whisper)}</i>`
        : `${linkName(clickerName, clickerId, clickerUsername)} read this whisper 📖`;
      await editCard(ctx, whisper.groupId, whisper.groupMessageId, finalText);
    } else {
      // Partially read (multi only)
      await editCard(
        ctx,
        whisper.groupId,
        whisper.groupMessageId,
        cardPartialRead(whisper),
        whisperKeyboard(id, hideBurn),
      );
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
