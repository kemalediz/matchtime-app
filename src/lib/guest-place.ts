/**
 * WHERE A GUEST'S GAME IS (T613), for the clear booking confirmation a
 * partner club's guest gets (first come, `partner-guest.ts`, or picked,
 * `organiser-pick.ts`). Thin I/O over the guest card's facts.
 */
/** Where a guest's game is, for his booking confirmation (T613): the
 *  venue, its address and its map link, as the guest card reads them.
 *  Unreadable: the venue name alone (never a guess). */
export async function guestPlaceOf(matchId: string, venue: string | null): Promise<{ venue: string | null; address: string | null; mapUrl: string | null }> {
  try {
    const { loadGuestMatchFacts } = await import("./guest-card/facts");
    const f = await loadGuestMatchFacts(matchId);
    if (f) return { venue: f.venue ?? venue, address: f.address, mapUrl: f.mapUrl };
  } catch (err) {
    console.error(`[guest-place] match ${matchId}: the venue's address was not read:`, err instanceof Error ? err.message : "failed");
  }
  return { venue, address: null, mapUrl: null };
}
