import { randomUUID } from "node:crypto";

export interface Whisper {
  id: string;
  senderId: number;
  senderName: string;
  recipientIds: number[];
  recipientUsernames: string[];
  recipientNames: string[];
  message: string;
  groupId: number;
  createdAt: number;
}

const TTL_MS = 24 * 60 * 60 * 1000;
const store = new Map<string, Whisper>();

export function saveWhisper(data: Omit<Whisper, "id" | "createdAt">): string {
  const id = randomUUID();
  store.set(id, { ...data, id, createdAt: Date.now() });
  return id;
}

export function getWhisper(id: string): Whisper | undefined {
  return store.get(id);
}

export function startCleanup(intervalMs = 30 * 60 * 1000): NodeJS.Timeout {
  return setInterval(() => {
    const now = Date.now();
    for (const [id, whisper] of store) {
      if (now - whisper.createdAt > TTL_MS) {
        store.delete(id);
      }
    }
  }, intervalMs);
}
