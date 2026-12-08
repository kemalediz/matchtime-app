/**
 * The Pi's log line for one club's participant sweep. Counts only, plus
 * the user ids of guests the sweep made ordinary members (8 Dec 2026).
 * Never a phone number.
 */
export interface SyncParticipantsResult {
  added?: number;
  alreadyKnown?: number;
  skippedNoPhone?: number;
  restoredMembership?: number;
  adopted?: number;
  adoptedUserIds?: string[];
  total?: number;
}

export function formatSyncParticipantsLog(orgName: string, r: SyncParticipantsResult): string {
  const ids = r.adoptedUserIds?.length ? ` (${r.adoptedUserIds.join(", ")})` : "";
  return `[sync-participants] ${orgName}: ${r.added ?? 0} added, ${r.alreadyKnown ?? 0} known, ${r.skippedNoPhone ?? 0} no-phone, ${r.restoredMembership ?? 0} restored, ${r.adopted ?? 0} adopted${ids}, total=${r.total ?? 0}`;
}
