import { randomUUID } from "node:crypto";

export type WhisperType = "text" | "voice";

export interface Opener {
  id: number;
  name: string;
  username?: string;
}

export interface Whisper {
  id: string;
  type: WhisperType;
  senderId: number;
  senderName: string;
  recipientIds: number[];
  recipientUsernames: string[];
  recipientNames: string[];
  anyoneCanOpen: boolean;
  openers: Opener[];
  message: string;
  voiceFileId: string;
  groupId: number;
  groupMessageId: number | null;
  openedKeys: Set<string>;
  burned: boolean;
  createdAt: number;
}

const TTL_MS = 24 * 60 * 60 * 1000;
const store = new Map<string, Whisper>();

// ── Stats ──────────────────────────────────────────────────────────────────
const groupsSeen = new Set<number>();
let whispersToday = 0;
let lastResetDate = new Date().toDateString();

function tickStats(groupId: number): void {
  groupsSeen.add(groupId);
  const today = new Date().toDateString();
  if (today !== lastResetDate) { whispersToday = 0; lastResetDate = today; }
  whispersToday++;
}

export function getStats(): { groups: number; today: number } {
  return { groups: groupsSeen.size, today: whispersToday };
}

// ── CRUD ───────────────────────────────────────────────────────────────────
export function saveWhisper(
  data: Omit<Whisper, "id" | "createdAt" | "openedKeys" | "burned" | "groupMessageId" | "openers">,
): string {
  const id = randomUUID();
  store.set(id, {
    ...data,
    id,
    createdAt: Date.now(),
    openedKeys: new Set(),
    openers: [],
    burned: false,
    groupMessageId: null,
  });
  tickStats(data.groupId);
  return id;
}

export function getWhisper(id: string): Whisper | undefined {
  return store.get(id);
}

export function setGroupMessageId(id: string, messageId: number): void {
  const w = store.get(id);
  if (w) w.groupMessageId = messageId;
}

// ── Recipient access checks ────────────────────────────────────────────────

export function isRecipient(
  whisper: Whisper,
  clickerId: number,
  clickerUsername: string,
): { yes: boolean; byId: boolean } {
  if (whisper.anyoneCanOpen) return { yes: true, byId: clickerId > 0 };
  const byId = whisper.recipientIds.includes(clickerId);
  const byUname =
    !byId &&
    clickerUsername !== "" &&
    whisper.recipientUsernames.includes(clickerUsername);
  return { yes: byId || byUname, byId };
}

export function isOpenedBy(whisper: Whisper, clickerId: number, clickerUsername: string): boolean {
  if (whisper.anyoneCanOpen) return whisper.openers.some((o) => o.id === clickerId);
  return (
    whisper.openedKeys.has(`id:${clickerId}`) ||
    (clickerUsername !== "" && whisper.openedKeys.has(`u:${clickerUsername}`))
  );
}

export function markOpenedBy(
  whisper: Whisper,
  clickerId: number,
  clickerUsername: string,
  clickerName: string,
  byId: boolean,
): void {
  // Always track who opened for display purposes
  if (!whisper.openers.some((o) => o.id === clickerId)) {
    whisper.openers.push({ id: clickerId, name: clickerName, username: clickerUsername || undefined });
  }
  // For named-recipient whispers, also maintain openedKeys for allOpened() check
  if (!whisper.anyoneCanOpen) {
    const key = byId ? `id:${clickerId}` : `u:${clickerUsername}`;
    whisper.openedKeys.add(key);
  }
}

export function allOpened(whisper: Whisper): boolean {
  if (whisper.anyoneCanOpen) return false; // anyone-whispers never "close"
  return whisper.openedKeys.size >= whisper.recipientIds.length;
}

export function getOpenedNames(whisper: Whisper): string[] {
  if (whisper.anyoneCanOpen) return whisper.openers.map((o) => o.name);
  const names: string[] = [];
  for (let i = 0; i < whisper.recipientIds.length; i++) {
    const rid = whisper.recipientIds[i]!;
    const runame = whisper.recipientUsernames[i] ?? "";
    const rname = whisper.recipientNames[i] ?? "";
    if (rid !== -1 && whisper.openedKeys.has(`id:${rid}`)) names.push(rname);
    else if (runame && whisper.openedKeys.has(`u:${runame}`)) names.push(rname);
  }
  return names;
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
