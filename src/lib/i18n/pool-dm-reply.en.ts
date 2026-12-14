/**
 * A PLAYER-LIST MEMBER'S OWN DM, ANSWERED (Kemal, 14 Dec 2026, T606),
 * ENGLISH. Someone on the player list who is in no club and has no live
 * offer writes to MatchTime ("can you sign me up for this?", "when's the
 * next game?"): the four replies on the mock-up board, built from his
 * profile and open games only (`pool/dm-games-copy.ts`). The offer's own
 * lines (`offer_further`, the booking confirmation, the footer, "first game free") are
 * reused from their tables; only what is new lives here.
 *
 * House rules (`pool/__tests__/dm-games-copy.test.ts`): no em or en dash,
 * "bench" never "waiting list", no organiser or member name, no phone
 * number, no price, Turkish never equal to English. WhatsApp bold is *one
 * star*.
 */
const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

export const poolDmReplyEn = {
  // ── Screen 1: the nearest game, a little beyond his limit ──
  further_game: (p: { club: string; game: string; day: string; venue: string; places: number }) =>
    `⚽ The nearest game that needs players is *${p.club}*'s ${p.game} on *${p.day}* at ${p.venue}. They need ${p.places} ${plural(p.places, "player", "players")}.`,
  book_cta: (p: { link: string }) => `Reply *YES* and I'll book you in, or tap: ${p.link}`,

  // ── Screen 2: open games within his own distance ──
  games_head: (p: { n: number }) =>
    p.n === 1 ? "Here's the next game near you that needs players:" : `Here are the next ${p.n} games near you that need players:`,
  game_line: (p: { club: string; game: string; day: string }) => `⚽ *${p.club}*, ${p.game}, *${p.day}*`,
  places_open: (p: { places: number }) => `🙋 ${p.places} ${plural(p.places, "place", "places")} open`,
  take_one: (p: { link: string }) => `Reply *YES* to take a place, or tap: ${p.link}`,
  tap: (p: { link: string }) => `Tap: ${p.link}`,
  take_many: "Reply with the number to take a place, or tap its link.",

  // ── Screen 3: nothing open near him ──
  nothing: "Nothing near you needs players right now.",
  settings: (p: { area: string | null; travel: string; days: string; formats: string }) =>
    `Your settings: ${p.area ? `around *${p.area}*, ` : ""}${p.travel}, ${p.days}, ${p.formats}.`,
  will_message: "I'll message you as soon as a club near you needs a player.",
  travel_further: (p: { link: string }) => `Happy to travel further? Change it here: ${p.link}`,

  // ── Screen 4: a question MatchTime can't answer from its facts ──
  cant_help: (p: { link: string }) =>
    `Sorry, I can't help with that one here.\nWhat I do: find games near you that need players, and message you with a place when one comes up.\nAsk me "when's the next game?" any time.\nYour details: ${p.link}`,

  // ── A game whose club has not asked the player list (Kemal, 14 Dec 10:58) ──
  /** To him: the club is asked first. */
  asked_club: "I've asked the organiser if you can have a place. I'll let you know.",
  /** To him, when the organiser says yes: on top of the game's offer. */
  club_yes: "✅ Good news: the organiser said yes.",
  /** To him, when the organiser says no, or has not answered by the cut-off. No names. */
  club_no: (p: { club: string; day: string }) =>
    `Sorry, the place in ${p.club}'s game on ${p.day} isn't available this time. I'll message you when another game near you needs a player.`,
  /** To the club's organisers (their language). First name only, never a number. */
  organiser_ask: (p: { name: string; day: string; miles: string; formats: string; link: string }) =>
    `🙋 ${p.name} from the MatchTime player list would like to play in your game on ${p.day}. Their area is about ${p.miles} from the venue, and they play ${p.formats}. You haven't asked the player list for this game, so I'm checking with you first: happy to offer ${p.name} one of your open places? Tap to answer: ${p.link}`,
  // ── The organisers' answer page ──
  page_title: "A player from the MatchTime player list",
  page_body: (p: { name: string; club: string; day: string; miles: string; formats: string }) =>
    `${p.name} would like to play in ${p.club}'s game on ${p.day}. Their area is about ${p.miles} from the venue, and they play ${p.formats}. If you say yes, MatchTime offers them one of your open places, and you'll hear when they take it.`,
  page_yes: "Yes, offer them the place",
  page_no: "No, not this time",
  page_done_yes: "Done. MatchTime has offered them the place.",
  page_done_no: "Done. MatchTime will let them know, kindly.",
  page_closed: "This request has already been answered, or the game is no longer open.",
  page_already: "Done. They already have a place or an offer for this game, so nothing more is needed.",
};

export type PoolDmReplyStrings = { readonly [K in keyof typeof poolDmReplyEn]: (typeof poolDmReplyEn)[K] };
