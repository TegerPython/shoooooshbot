export interface PendingVoice {
  targetId: number;        // -1 if only username known (@mention flow)
  targetUsername: string;  // populated for @mention flow
  targetName: string;
  groupId: number;
  expiresAt: number;
}

const pending = new Map<number, PendingVoice>();
const TTL_MS = 2 * 60 * 1000;

export function setPending(userId: number, data: Omit<PendingVoice, "expiresAt">): void {
  pending.set(userId, { ...data, expiresAt: Date.now() + TTL_MS });
}

export function getPending(userId: number): PendingVoice | null {
  const p = pending.get(userId);
  if (!p) return null;
  if (Date.now() > p.expiresAt) { pending.delete(userId); return null; }
  return p;
}

export function clearPending(userId: number): void {
  pending.delete(userId);
}
