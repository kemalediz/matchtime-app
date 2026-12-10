/**
 * BRINGING A GUEST WHO PLAYED INTO THE CLUB'S GROUP, ENGLISH (Kemal,
 * 8 Dec 2026). The flow is `pool/guest-group-invite-rules.ts`; the words
 * shared with the pool's joining flow (the invite link DM, the card's
 * buttons) stay in `pool-invite.*.ts`.
 *
 * Its own table, as the pool's copy is: one feature's words, typed, a
 * missing Turkish key is a tsc error, and the house rules are unit tested
 * (`__tests__/guest-group-invite-copy.test.ts`).
 *
 * PRIVACY. The guest's DMs name the club only. The organisers' question
 * names him (first name and last initial) and his home club, never his
 * number. His number appears in ONE text only, `hand_over_notice`, to the
 * club's organisers, once he and they have both said yes and MatchTime
 * cannot send the link itself. Nothing here tells him the club said no.
 */
const guestOf = (from: string | null | undefined) => (from ? `guest from ${from}` : "a guest");

export const guestGroupInviteEn = {
  // ── To the guest (his language) ───────────────────────────────────────
  ask_dm: (p: { club: string; day: string; link: string }) =>
    `⚽ Thanks for playing with *${p.club}* on ${p.day}, hope you enjoyed it. Would you like to join their WhatsApp group to hear about future games? Just reply yes or no, or answer here: ${p.link}`,
  passed_on_dm: (p: { club: string }) =>
    `👍 Good news: *${p.club}* would like to have you in their group. I've passed your number to their organisers, who will add you.`,
  /** My invitations, after his Join tap, when his number went to the organisers. */
  inv_passed_on: "Done. Your number is going to their organisers, who will add you to the group.",
  /** His typed yes, while the organisers have still to agree. */
  reply_yes_waiting: (p: { club: string }) =>
    `👍 Great, I've asked *${p.club}*'s organisers. If they'd like you in the group, I'll let you know here.`,
  /** An organiser's Invite to club: his typed yes while the group's link is not ready yet. */
  reply_yes_link_soon: (p: { club: string }) => `👍 Great, I'll send you *${p.club}*'s group link here as soon as it's ready.`,
  /** An organiser's Invite to club: his typed no (he may never have played with them). */
  reply_no_invited: "👍 No problem, thanks for letting me know.",
  /** His typed no. */
  reply_no: (p: { club: string }) => `👍 No problem. Thanks again for playing with *${p.club}*.`,
  /** His typed "not now" (Kemal, 8 Dec 2026): asked again after his next game. */
  reply_later: (p: { club: string }) => `👍 No problem, I'll ask again after your next game with *${p.club}*.`,
  /** His "not now" on the last ask this club may make: nothing more is promised. */
  reply_later_last: (p: { club: string }) => `👍 No problem, I won't ask again. Thanks for playing with *${p.club}*.`,
  /** His typed no within 24 hours of his "not now" (Kemal, 8 Dec 2026): now
   *  a firm no, never asked again. */
  reply_no_firm: (p: { club: string }) => `👍 Got it, I won't ask you again. Thanks for playing with *${p.club}*.`,
  /** My invitations: the third button on a guest's question, next to Join and No thanks. */
  inv_not_now: "Not now",
  /** My invitations, after his Not now tap. */
  inv_later: "No problem. We'll ask again after your next game with them.",
  /** My invitations, after his Not now tap on the last ask. */
  inv_later_last: "No problem. We won't ask again.",
  /** His typed answer while two clubs' questions are open: which one? */
  reply_which_guest: (p: { link: string }) =>
    `🙋 I've asked you about more than one club. Please swipe-reply to the message about the club you mean, or answer here: ${p.link}`,

  // ── To the organisers (the club's language) ───────────────────────────
  /** By DM (no admin group): a reply in words, or the card's button. */
  wants_join_dm: (p: { name: string; from?: string | null; day: string; link: string }) =>
    `🙋 ${p.name} (${guestOf(p.from)}) played on ${p.day} and would like to join the group. Shall I send them an invite? Just reply yes or no, or tap Send the invite link on their card: ${p.link}`,
  /** In the admin group: a YES there is the club's yes (the safe-YES rule). */
  wants_join_hq: (p: { name: string; from?: string | null; day: string; link: string }) =>
    `🙋 ${p.name} (${guestOf(p.from)}) played on ${p.day} and would like to join the group. Shall I send them an invite? Say *@Match Time YES* here, or tap Send the invite link on their card: ${p.link}`,
  /** The guest card once his number went to them: no link is coming. */
  card_handed_over: "Their number has been sent to you. Please add them to the WhatsApp group.",
  /** The organiser's tap, when no link can be sent and his number goes to them. */
  card_handed_over_toast: "Done. I'm sending you their number so you can add them to the group.",
  /** The admin group's YES, one line back. */
  hq_yes_ack: (p: { name: string }) => `✅ Thanks, sorting out ${p.name}'s invite to the group.`,
  /** An organiser's no by DM, one line back. The guest is never told. */
  dm_no_ack: (p: { name: string }) => `👍 OK, no invite for ${p.name}. They won't be told.`,
  /** An organiser's typed answer while two guests wait: which one? Nothing is answered. */
  reply_which_club: (p: { link: string }) =>
    `🙋 I've asked you about more than one guest. Please swipe-reply to the message about the one you mean, or tap their card: ${p.link}`,
  /** Both said yes and MatchTime cannot get the group's link: the number. */
  hand_over_notice: (p: { name: string; phone: string }) =>
    `✅ ${p.name} would like to join and you said yes, but I can't get the group's invite link myself. Please add them to the WhatsApp group: ${p.name}, ${p.phone}. If you make MatchTime an admin of the group, I can send the link myself next time.`,

  // ── Help (@Match Time help partners, the web guide) ───────────────────
  help_admin:
    "When a guest who played wants to join your WhatsApp group, MatchTime asks you first: say *@Match Time YES* in your admin group, or reply yes or no if it asked you by DM, or tap Send the invite link on their card. Only when you both say yes do they get the group's invite link. If MatchTime can't get the link, you get their number to add them yourselves.",
  help_player:
    "After you play for a club as a guest, MatchTime may ask whether you'd like to join that club's WhatsApp group. Just reply yes, no or not now to its message. If you say yes and the club agrees, you get the invite. No means it won't ask again for that club; not now means it asks again after your next game there, three times at most.",
};

export type GuestGroupInviteStrings = typeof guestGroupInviteEn;
