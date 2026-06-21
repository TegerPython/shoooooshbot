import { randomUUID } from "node:crypto";

export type WhisperType = "text" | "voice";

export interface Whisper {
  id: string;
  type: WhisperType;
  senderId: number;
  senderName: string;
  recipientIds: number[];
  recipientUsernames: string[];
  recipientNames: string[];
  message: string;
  voiceFileId: string;
  groupId: number;
  groupMessageId: number | null;
  opened: boolean;
  burned: boolean;
  createdAt: number;
}

const TTL_MS = 24 * 60 * 60 * 1000;
const store = new Map<string, Whisper>();

export function saveWhisper(
  data: Omit<Whisper, "id" | "createdAt" | "opened" | "burned" | "groupMessageId">,
): string {
  const id = randomUUID();
  store.set(id, {
    ...data,
    id,
    createdAt: Date.now(),
    opened: false,
    burned: false,
    groupMessageId: null,
  });
  return id;
}

export function getWhisper(id: string): Whisper | undefined {
  return store.get(id);
}

export function setGroupMessageId(id: string, messageId: number): void {
  const w = store.get(id);
  if (w) w.groupMessageId = messageId;
}

export function markOpened(id: string): void {
  const w = store.get(id);
  if (w) w.opened = true;
}

export function markBurned(id: string): void {
  const w = store.get(id);
  if (w) { w.burned = true; store.delete(id); }
}

export function startCleanup(intervalMs = 30 * 60 * 1000): NodeJS.Timeout {
  return setInterval(() => {
    const now = Date.now();
    for (const [id, whisper] of store) {
      if (now - whisper.createdAt > TTL_MS) store.delete(id);
    }
  }, intervalMs);
}
