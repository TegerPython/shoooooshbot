import type { Message, MessageEntity } from "grammy/types";

export interface ParsedWhisper {
  recipientIds: number[];
  recipientUsernames: string[];
  recipientNames: string[];
  message: string;
  anyoneCanOpen: boolean;
}

function displayName(first?: string, last?: string, username?: string): string {
  if (first) return last ? `${first} ${last}` : first;
  return username ? `@${username}` : "Unknown";
}

function extractRecipientsFromEntities(
  text: string,
  entities: MessageEntity[],
  startIdx: number,
  afterOffset: number,
): { recipientIds: number[]; recipientUsernames: string[]; recipientNames: string[]; lastOffset: number } {
  const recipientIds: number[] = [];
  const recipientUsernames: string[] = [];
  const recipientNames: string[] = [];
  let lastOffset = afterOffset;

  for (let i = startIdx; i < entities.length; i++) {
    const e = entities[i]!;
    if (e.offset < afterOffset) continue;
    const gap = text.slice(lastOffset, e.offset).trim();
    if (gap) break;

    if (e.type === "mention") {
      const username = text.slice(e.offset + 1, e.offset + e.length);
      recipientIds.push(-1);
      recipientUsernames.push(username.toLowerCase());
      recipientNames.push(`@${username}`);
      lastOffset = e.offset + e.length;
    } else if (e.type === "text_mention" && e.user) {
      const u = e.user;
      recipientIds.push(u.id);
      recipientUsernames.push(u.username ? u.username.toLowerCase() : "");
      recipientNames.push(displayName(u.first_name, u.last_name, u.username));
      lastOffset = e.offset + e.length;
    } else {
      break;
    }
  }

  return { recipientIds, recipientUsernames, recipientNames, lastOffset };
}

// Parse explicit @mentions from a /shush command (entities-based, no bot entity needed)
export function parseShushCommand(
  text: string,
  entities: MessageEntity[],
  replyFrom: { id: number; first_name: string; last_name?: string; username?: string } | undefined,
): ParsedWhisper {
  const cmdEntity = entities.find((e) => e.type === "bot_command" && e.offset === 0);
  const afterCmd = cmdEntity ? cmdEntity.offset + cmdEntity.length : 0;

  // Only look at entities AFTER the command
  const afterCmdEntities = entities.filter((e) => e.offset >= afterCmd);
  const { recipientIds, recipientUsernames, recipientNames, lastOffset } =
    extractRecipientsFromEntities(text, afterCmdEntities, 0, afterCmd);

  // Explicit mentions always win over reply
  if (recipientIds.length > 0) {
    return {
      recipientIds,
      recipientUsernames,
      recipientNames,
      message: text.slice(lastOffset).trim(),
      anyoneCanOpen: false,
    };
  }

  // No explicit mentions — fall back to reply target
  if (replyFrom) {
    const name = displayName(replyFrom.first_name, replyFrom.last_name, replyFrom.username);
    return {
      recipientIds: [replyFrom.id],
      recipientUsernames: replyFrom.username ? [replyFrom.username.toLowerCase()] : [""],
      recipientNames: [name],
      message: text.slice(afterCmd).trim(),
      anyoneCanOpen: false,
    };
  }

  // No recipients, no reply → anyone-can-open
  return {
    recipientIds: [],
    recipientUsernames: [],
    recipientNames: [],
    message: text.slice(afterCmd).trim(),
    anyoneCanOpen: true,
  };
}

export function parseWhisperText(
  msg: Message.TextMessage,
  botUsername: string,
): ParsedWhisper | null {
  return parseFromTextAndEntities(
    msg.text,
    msg.entities ?? [],
    botUsername,
    msg.reply_to_message ?? null,
  );
}

export function parseWhisperCaption(
  msg: Message,
  botUsername: string,
): ParsedWhisper | null {
  if (!msg.caption) return null;
  return parseFromTextAndEntities(
    msg.caption,
    (msg as Message.VoiceMessage).caption_entities ?? [],
    botUsername,
    msg.reply_to_message ?? null,
  );
}

function parseFromTextAndEntities(
  text: string,
  entities: MessageEntity[],
  botUsername: string,
  replyTo: Message | null,
): ParsedWhisper | null {
  const botMentionTag = `@${botUsername}`.toLowerCase();

  const botEntityIdx = entities.findIndex(
    (e) =>
      e.type === "mention" &&
      text.slice(e.offset, e.offset + e.length).toLowerCase() === botMentionTag,
  );
  if (botEntityIdx === -1) return null;

  const botEntity = entities[botEntityIdx]!;
  const afterBot = botEntity.offset + botEntity.length;

  // Explicit mentions always take priority over reply
  const { recipientIds, recipientUsernames, recipientNames, lastOffset } =
    extractRecipientsFromEntities(text, entities, botEntityIdx + 1, afterBot);

  if (recipientIds.length > 0) {
    return {
      recipientIds,
      recipientUsernames,
      recipientNames,
      message: text.slice(lastOffset).trim(),
      anyoneCanOpen: false,
    };
  }

  // Fall back to reply
  if (replyTo?.from) {
    const from = replyTo.from;
    return {
      recipientIds: [from.id],
      recipientUsernames: from.username ? [from.username.toLowerCase()] : [""],
      recipientNames: [displayName(from.first_name, from.last_name, from.username)],
      message: text.slice(afterBot).trim(),
      anyoneCanOpen: false,
    };
  }

  // No recipients — anyone can open if there's a message
  const whisperText = text.slice(afterBot).trim();
  if (!whisperText) return null;
  return {
    recipientIds: [],
    recipientUsernames: [],
    recipientNames: [],
    message: whisperText,
    anyoneCanOpen: true,
  };
}
