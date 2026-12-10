/**
 * THE NEW PLAYER WELCOME DM'S WORDS, ENGLISH (Kemal, approved 10 Dec 2026
 * 22:08; the mock-up board's panel 1). Turkish in `welcome-dm.tr.ts`, same
 * keys (a missing key is a tsc error). Assembled by `composeWelcomeDm`
 * (src/lib/welcome-dm-rules.ts), one line per feature the club has on.
 *
 * House rules: no em or en dashes, "bench" never "waiting list", no
 * time-of-day greetings. Deterministic, never shown to a model.
 */
export const welcomeDmEn = {
  /** `games`: "the Tuesday 7-a-side at 21:30", or this group's games. */
  opener: (p: { club: string; player: string | null; game: { name: string; time: string } | null }) =>
    `👋 Welcome to *${p.club}*${p.player ? `, ${p.player}` : ""}! I'm MatchTime and I help run ${p.game ? `the ${p.game.name} at ${p.game.time}` : "this group's games"}. Here's how it works:`,

  // ── ✅ Playing: one per squad type, then the reacts and the maybe ──
  playing_weekly: `✅ *Playing:* say *In* or *Out* in the group, no need to tag me.`,
  playing_rolling: (p: { organisersPick: boolean }) =>
    `✅ *Playing:* this group keeps the same squad each week: if you played last time, you're in, and you only say *Out* if you can't make it. Not in the squad yet? ${p.organisersPick ? "Say *In* to go on the bench." : "Say *In*."} No need to tag me.`,
  playing_from_list: `✅ *Playing:* the organisers set the squad list. Can't make it? Say *Out* in the group, no need to tag me.`,
  playing_monthly: (p: { organisersPick: boolean }) =>
    `✅ *Playing:* this group has a monthly squad. Regulars are in every game of the month and say *Out* if they can't make one. Not a regular? When a place is open, ${p.organisersPick ? "say *In* to go on the bench, and the organisers pick who plays." : "say *In* to take it."} No need to tag me.`,
  reacts: (p: { bench: boolean }) => `I react ✅ when you're in, ${p.bench ? "🪑 on the bench, " : ""}👋 when you're out.`,
  maybe: `Not sure? Say *maybe* and I'll check with you about 24 hours before.`,

  // ── 🪑 Bench ──
  bench: `🪑 *Bench:* once we're full, a late *In* goes on the bench, and the first on the bench moves up if someone drops out.`,
  bench_organiser: `🪑 *Bench:* say *In* to go on the bench, and the organisers pick who takes each open place.`,

  // ── 📋 The list ──
  list_head: `📋 *The list:*`,
  /** The first clause after a heading starts lower case ("if you can't
   *  play"), except the word "I". */
  lead: (clause: string) => (/^I\b/.test(clause) ? clause : clause.charAt(0).toLowerCase() + clause.slice(1)),
  /** The daily 17:00 update (daily-update-rules.ts). `thin`: BENCH_THIN_BELOW. */
  list_daily: (p: { thin: number }) => `I post it in the group at 5pm each day until the squad is full with ${p.thin} on the bench.`,
  list_deadline: (p: { day: string; time: string }) => `If you can't play, say *Out* before *${p.day} ${p.time}*.`,
  list_final: (p: { day: string; time: string }) => `I post the final list in the group on ${p.day} at ${p.time}.`,
  /** Organisers mode (`listAnnouncer` "organisers"). Never both off. */
  organisers_share: (p: { list: boolean; teams: boolean }): string =>
    p.list && p.teams
      ? `📋 *The list:* the organisers share the squad list and the teams with you.`
      : p.list
        ? `📋 *The list:* the organisers share the squad list with you.`
        : `⚖️ *Teams:* the organisers share the teams with you.`,

  // ── The features ──
  teams: `⚖️ *Teams:* on match day, tag me and ask (for example *@Match Time make the teams*) for two balanced sides.`,
  ratings_and_mom: `⭐ *Ratings and Man of the Match:* the morning after each game I DM you a private link to rate the others and pick the standout player.`,
  ratings: `⭐ *Ratings:* the morning after each game I DM you a private link to rate the others.`,
  mom_organisers: `🏆 *Man of the Match:* after each game the organisers pick the standout player.`,
  fees: (p: { mode: "card" | "bank" | "card-and-bank" }) =>
    `💷 *Match fees:* after each game I DM you a link to pay ${p.mode === "card" ? "by card" : p.mode === "bank" ? "by bank" : "by card or bank"}.`,
  friend: `👥 *Bringing a friend:* say so in the group and I'll DM you a link to send them.`,
  remind: `⏰ *Reminders:* tag me and say when (for example *@Match Time remind me Thursday*) and I'll DM you then.`,

  // ── ❓ Help ──
  help: `❓ Anything else: tag *@Match Time help* in the group, or message me *help* here.`,
  /** Attendance off: In and Out are not read, only a tag. */
  help_tag_only: `❓ Anything else: tag me in the group (for example *@Match Time help*), or message me *help* here.`,
};

export type WelcomeDmStrings = typeof welcomeDmEn;
