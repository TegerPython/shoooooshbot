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

// ── Helpers ──────────────────────────────────────────────────────────────────

function esc(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function linkName(name: string, id: number): string {
  if (id > 0) return `<a href="tg://user?id=${id}">${esc(name)}</a>`;
  return esc(name);
}

function linkedOpeners(whisper: Whisper): string {
  return whisper.openers.map((o) => linkName(o.name, o.id)).join(", ");
}

// ── Card builders ─────────────────────────────────────────────────────────────

function whisperKeyboard(id: string, hideburn: boolean): InlineKeyboard {
  const kb = new InlineKeyboard().text("Open 📖", `${OPEN_PREFIX}${id}`);
  if (!hideburn) kb.text("Burn 🔥", `${BURN_PREFIX}${id}`);
  return kb;
}

function cardUnread(label: string): string {
  return `🔒 Whisper\n<b>For:</b> ${label}`;
}

function cardPartialRead(label: string, whisper: Whisper): string {
  return `🔒 Whisper\n<b>For:</b> ${label}\n<i>Read by: ${linkedOpeners(whisper)}</i>`;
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

// ── /shush command ────────────────────────────────────────────────────────────

function senderName(from: { first_name: string; last_name?: string }): string {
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

    if (!parsed.message && !parsed.anyoneCanOpen && parsed.recipientIds.length === 0) {
      await ctx.reply(
        "Usage:\n• /shush @username your message\n• /shush @user1 @user2 message\n• Reply to a message → /shush your message\n• /shush message for everyone (anyone can open)",
        { reply_to_message_id: msg.message_id },
      );
      return;
    }

    // Require a message for normal whispers
    if (!parsed.anyoneCanOpen && !parsed.message) {
      await ctx.reply("Add a message after the recipient tag.", { reply_to_message_id: msg.message_id });
      return;
    }
    if (!parsed.message) {
      await ctx.reply("Add a message.", { reply_to_message_id: msg.message_id });
      return;
    }

    try { await ctx.deleteMessage(); } catch { /* no perms */ }

    const label = parsed.anyoneCanOpen ? "everyone" : parsed.recipientNames.join(", ");
    const multi = parsed.recipientIds.length > 1;
    // anyone-whisper: hide burn button at first? No — show it so group can burn it (first burner wins).
    // Actually burn should work for anyone whispers too.
    const hideBurn = multi && !parsed.anyoneCanOpen;

    const id = saveWhisper({
      type: "text",
      senderId: from.id,
      senderName: senderName(from),
      recipientIds: parsed.recipientIds,
      recipientUsernames: parsed.recipientUsernames,
      recipientNames: parsed.recipientNames,
      anyoneCanOpen: parsed.anyoneCanOpen,
      message: parsed.message,
      voiceFileId: "",
      groupId: ctx.chat!.id,
    });

    const sent = await ctx.api.sendMessage(
      ctx.chat!.id,
      cardUnread(label),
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
      await ctx.reply("↩️ Reply to a message first.");
      return;
    }

    const from = ctx.from;
    if (!from) return;

    try { await ctx.deleteMessage(); } catch { /* no perms */ }

    const targetName = senderName(target);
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
    if (!parsed || (!parsed.anyoneCanOpen && parsed.recipientIds.length === 0)) return next();
    if (!parsed.message && !parsed.anyoneCanOpen) return next();
    if (!parsed.message) return next();

    const from = msg.from;
    if (!from) return next();

    try { await ctx.deleteMessage(); } catch { /* no perms */ }

    const label = parsed.anyoneCanOpen ? "everyone" : parsed.recipientNames.join(", ");
    const multi = parsed.recipientIds.length > 1;
    const hideBurn = multi && !parsed.anyoneCanOpen;

    const id = saveWhisper({
      type: "text",
      senderId: from.id,
      senderName: senderName(from),
      recipientIds: parsed.recipientIds,
      recipientUsernames: parsed.recipientUsernames,
      recipientNames: parsed.recipientNames,
      anyoneCanOpen: parsed.anyoneCanOpen,
      message: parsed.message,
      voiceFileId: "",
      groupId: ctx.chat!.id,
    });

    const sent = await ctx.api.sendMessage(
      ctx.chat!.id,
      cardUnread(label),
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
    const name = senderName(from);

    try {
      await ctx.api.sendVoice(
        pending.targetId,
        fileId,
        { caption: `🎙 <b>Voice message from ${esc(name)}</b>`, parse_mode: "HTML" },
      );
      await ctx.reply("✅ Delivered.");

      // Notify group that target received a voice whisper
      try {
        await ctx.api.sendMessage(
          pending.groupId,
          `🎙 ${linkName(pending.targetName, pending.targetId)}, you have a voice whisper from ${linkName(name, from.id)} — check your DM with the bot.`,
          { parse_mode: "HTML" },
        );
      } catch { /* group message is best-effort */ }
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
    const clickerName = senderName(clicker);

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
          `${linkName(clickerName, clickerId)} burnt this 🔥`,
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

    const label = whisper.anyoneCanOpen ? "everyone" : whisper.recipientNames.join(", ");
    const multi = whisper.recipientIds.length > 1;
    const hideBurn = multi && !whisper.anyoneCanOpen;

    if (whisper.anyoneCanOpen) {
      // Anyone whisper — stays open, accumulates readers
      await editCard(
        ctx,
        whisper.groupId,
        whisper.groupMessageId,
        cardPartialRead(label, whisper),
        whisperKeyboard(id, false), // always show burn for anyone-whisper
      );
    } else if (allOpened(whisper)) {
      // All named recipients have read it
      await editCard(
        ctx,
        whisper.groupId,
        whisper.groupMessageId,
        multi
          ? `📖 Whisper read\n<i>Read by: ${linkedOpeners(whisper)}</i>`
          : `${linkName(clickerName, clickerId)} read this 📖`,
      );
    } else {
      // Partially read (multi only)
      await editCard(
        ctx,
        whisper.groupId,
        whisper.groupMessageId,
        cardPartialRead(label, whisper),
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
