import type { Message, MessageEntity } from "grammy/types";

export interface ParsedWhisper {
  recipientIds: number[];
  recipientUsernames: string[];
  recipientNames: string[];
  message: string;
}

function displayName(first?: string, last?: string, username?: string): string {
  if (first) return last ? `${first} ${last}` : first;
  return username ? `@${username}` : "Unknown";
}

function extractRecipientsFromEntities(
  text: string,
  entities: MessageEntity[],
  botEntityIdx: number,
  afterBot: number,
): { recipientIds: number[]; recipientUsernames: string[]; recipientNames: string[]; lastOffset: number } {
  const recipientIds: number[] = [];
  const recipientUsernames: string[] = [];
  const recipientNames: string[] = [];
  let lastOffset = afterBot;

  for (let i = botEntityIdx + 1; i < entities.length; i++) {
    const e = entities[i]!;
    if (e.offset < afterBot) continue;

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

  if (replyTo?.from) {
    const from = replyTo.from;
    const whisperText = text.slice(afterBot).trim();
    // for voice whispers there may be no additional text — that's fine
    return {
      recipientIds: [from.id],
      recipientUsernames: from.username ? [from.username.toLowerCase()] : [],
      recipientNames: [displayName(from.first_name, from.last_name, from.username)],
      message: whisperText,
    };
  }

  const { recipientIds, recipientUsernames, recipientNames, lastOffset } =
    extractRecipientsFromEntities(text, entities, botEntityIdx, afterBot);

  if (recipientIds.length === 0) return null;

  const whisperText = text.slice(lastOffset).trim();

  return { recipientIds, recipientUsernames, recipientNames, message: whisperText };
}
