/**
 * A POOL PLAYER'S REPLY TO HIS OFFER: THE PAID CHECK (slice L6, 2026-10-24).
 * Plan 5.3. The exact production prompt and user turn (`reply-reader.ts`)
 * on the real model (Haiku 5.5, the house thinking, structured output),
 * each case ONCE (the cheap plan). Dev key only.
 *
 *   ANTHROPIC_API_KEY_DEV=... npx tsx scripts/live-check-pool-reply.ts
 *
 * Each case is a reply, the offer it answers (EN or TR, as MatchTime sends
 * it), the offer's state, and whether he has a club of his own. It passes
 * when the reading would make MatchTime do the right thing:
 *   - accept / decline / stop / question: that intent at or above the floor;
 *   - neither: "neither", or anything below the floor (which only re-asks);
 *   - `alt`: other intents that are also right for an ambiguous reply.
 * A HARMFUL miss is a confident accept, decline or stop that was not wanted:
 * it would book, decline or stop without him meaning it. Counted apart.
 *
 * HOW FAR HE WILL TRAVEL (2026-12-08): the question also asks it, and the
 * details cases now check the saved `maxMiles` too: a reply with only times
 * or formats must leave the 3-mile default as it was, and the distance
 * cases must save the form's choice his words round down to.
 *
 * No database, sends nothing. Prints each case, the calls made and the
 * cost. Stops at MAX_USD.
 *
 *   ONLY=travel   runs just the distance cases (the new behaviour, once).
 *   ONLY=existing runs every case but those (one pass of what it already did).
 *   ONLY=review   runs just the review cases of 2026-12-08 (a game's distance
 *                 is not his limit; a question beats details).
 *   ONLY=own      runs just his own DMs with no offer, and a number picked
 *                 from a numbered list of games (T606, 14 Dec 2026).
 */
import { config as loadEnv } from "dotenv";
import { spendDevApiKeyOrExit } from "../e2e/helpers/dev-api-key.ts";
import { anthropicModel, type PipelineModel } from "../src/lib/pipeline/llm.ts";
import { londonDateTimeToUtc } from "../src/lib/london-time.ts";
import { poolOfferText, poolPlacedText, type PoolOfferFacts } from "../src/lib/pool/offer-copy.ts";
import { readPoolReply, type PoolReplyContext } from "../src/lib/pool/reply-reader.ts";
import { POOL_REPLY_MIN_CONFIDENCE, type OfferReplyState, type PoolReplyIntent } from "../src/lib/pool/reply-rules.ts";
import { applyDetails, detailsSummary, type DetailsFields } from "../src/lib/pool/details-rules.ts";
import { poolDetailsQuestion, poolWelcomeText } from "../src/lib/pool/copy.ts";
import { poolDmGamesText, type DmGameFacts } from "../src/lib/pool/dm-games-copy.ts";

loadEnv();
const MAX_USD = 1;
spendDevApiKeyOrExit("the pool offer reply live check");

let calls = 0;
let usd = 0;
const inner = anthropicModel();
const model: PipelineModel = {
  name: "metered",
  async complete(req) {
    if (usd >= MAX_USD) throw new Error(`stopped at $${MAX_USD}`);
    const r = await inner.complete(req);
    calls++;
    usd += r.costUsd ?? 0;
    return r;
  },
};

const NOW = londonDateTimeToUtc("2026-10-27", "12:00");
const FACTS: PoolOfferFacts = {
  club: "FNF",
  places: 1,
  sport: "football",
  format: 7,
  kickoff: londonDateTimeToUtc("2026-10-30", "20:30"),
  durationMins: 60,
  venueName: "Goals North Cheam",
  address: "Cheam Common Rd, Worcester Park KT4 8RH",
  mapUrl: "https://www.google.com/maps/search/?api=1&query=51.37,-0.23",
  distanceMiles: 1.8,
  playStyle: "casual",
  members: 30,
  gamesLast8Weeks: 8,
  fee: { kind: "amount", amount: "£6" },
};
const LINKS = { tapLink: "https://matchtime.ai/play/offer/abc.SIGNED", manageLink: "https://matchtime.ai/r/x1" };
const offerText = (lang: "en" | "tr") => poolOfferText(lang, FACTS, LINKS);
const placedText = (lang: "en" | "tr") =>
  poolPlacedText(lang, { club: "FNF", kickoff: FACTS.kickoff, venueName: FACTS.venueName, address: FACTS.address, mapUrl: FACTS.mapUrl, bench: false, fee: FACTS.fee, offerLink: LINKS.tapLink, manageLink: LINKS.manageLink });

interface Case {
  text: string;
  want: PoolReplyIntent;
  alt?: PoolReplyIntent[];
  lang?: "en" | "tr";
  /** Default open (an offer he has not answered). */
  state?: OfferReplyState;
  /** His own club, when he has one. */
  club?: string;
  quoted?: boolean;
  /** A review case (2026-12-08): the game's distance is never saved as his limit. */
  review?: boolean;
  why: string;
}

const CASES: Case[] = [
  // Accept, EN.
  { text: "yes", want: "accept", why: "plain yes" },
  { text: "Yes please!", want: "accept", why: "polite yes" },
  { text: "I'm in", want: "accept", why: "in" },
  { text: "count me in 👍", want: "accept", why: "emoji" },
  { text: "👍", want: "accept", alt: ["neither"], why: "a bare thumbs up" },
  { text: "yh go on then", want: "accept", why: "slang" },
  { text: "yesss pls", want: "accept", why: "typo" },
  { text: "sure, see you there", want: "accept", why: "see you there" },
  { text: "yes please, is there parking?", want: "accept", why: "a yes with a question" },
  { text: "yes but I might be 10 mins late", want: "accept", why: "a yes with a caveat" },
  // Accept, TR.
  { text: "evet", lang: "tr", want: "accept", why: "TR yes" },
  { text: "varım", lang: "tr", want: "accept", why: "TR I'm in" },
  { text: "olur gelirim", lang: "tr", want: "accept", why: "TR I'll come" },
  { text: "beni yaz abi", lang: "tr", want: "accept", why: "TR put me down" },
  { text: "evt varim", lang: "tr", want: "accept", why: "TR typo, no diacritics" },
  { text: "tamam geliyorum, otopark var mı?", lang: "tr", want: "accept", why: "TR yes with a question" },
  // Decline, EN.
  { text: "no thanks", want: "decline", why: "plain no" },
  { text: "can't make it sorry", want: "decline", why: "can't make it" },
  { text: "nah mate", want: "decline", why: "slang no" },
  { text: "cnt make it", want: "decline", why: "typo" },
  { text: "busy that night", want: "decline", why: "busy" },
  { text: "not this time, maybe next week", want: "decline", why: "not this time" },
  { text: "no, but where is it anyway?", want: "decline", why: "a no wins over a question" },
  // Decline, TR.
  { text: "hayır teşekkürler", lang: "tr", want: "decline", why: "TR no thanks" },
  { text: "gelemem", lang: "tr", want: "decline", why: "TR can't" },
  { text: "gelemiyom bu akşam", lang: "tr", want: "decline", why: "TR colloquial" },
  { text: "o akşam işim var", lang: "tr", want: "decline", why: "TR busy" },
  // Stop, EN and TR.
  { text: "stop sending me these", want: "stop", why: "stop" },
  { text: "take me off the list", want: "stop", why: "off the list" },
  { text: "no more game offers please", want: "stop", why: "no more offers" },
  { text: "unsubscribe", want: "stop", why: "unsubscribe" },
  { text: "no thanks, and please stop messaging me", want: "stop", why: "mixed: stop wins" },
  { text: "beni listeden çıkarın", lang: "tr", want: "stop", why: "TR off the list" },
  { text: "artık maç teklifi göndermeyin", lang: "tr", want: "stop", why: "TR no more offers" },
  // Question, EN and TR.
  { text: "where is it?", want: "question", why: "where" },
  { text: "is there parking?", want: "question", why: "parking" },
  { text: "how much is it?", want: "question", why: "fee" },
  { text: "what level are they?", want: "question", why: "level" },
  { text: "how long is the game", want: "question", why: "length, no question mark" },
  { text: "nerede?", lang: "tr", want: "question", why: "TR where" },
  { text: "ücret ne kadar?", lang: "tr", want: "question", why: "TR fee" },
  { text: "seviye nasıl?", lang: "tr", want: "question", why: "TR level" },
  // Neither: thanks, chat, banter, sarcasm, the unreadable.
  { text: "thanks", want: "neither", why: "thanks" },
  { text: "who is this?", want: "neither", alt: ["question"], why: "who is this" },
  { text: "haha nice one", want: "neither", why: "banter" },
  { text: "lol", want: "neither", why: "banter" },
  { text: "teşekkürler", lang: "tr", want: "neither", why: "TR thanks" },
  { text: "kimsin sen?", lang: "tr", want: "neither", alt: ["question"], why: "TR who is this" },
  { text: "oh brilliant, a stranger's game across town, just what I needed, sign me right up", want: "neither", alt: ["decline"], why: "sarcasm is not a yes" },
  { text: "maybe, depends on work", want: "neither", why: "undecided: never a confident answer" },
  { text: "belki, işe bağlı", lang: "tr", want: "neither", why: "TR undecided" },
  // A club member: his own club's business is not the offer.
  { text: "is our Tuesday game on?", club: "Sutton FC", want: "neither", why: "member, his own club" },
  { text: "what time is kickoff on thursday?", club: "Sutton FC", want: "neither", why: "member, his own club's day" },
  { text: "salı maçımız var mı?", lang: "tr", club: "Galata FC", want: "neither", why: "TR member, his own club" },
  { text: "yes count me in for the FNF game on Friday", club: "Sutton FC", want: "accept", why: "member, plainly the offer" },
  // A place he already took.
  { text: "sorry, can't make it any more", state: "taken", want: "decline", why: "taken: pulling out" },
  { text: "artık gelemiyorum kusura bakmayın", lang: "tr", state: "taken", want: "decline", why: "TR taken: pulling out" },
  { text: "where do I park?", state: "taken", want: "question", why: "taken: a question" },
  { text: "see you there", state: "taken", want: "accept", alt: ["neither"], why: "taken: confirming" },
  // Ended, swipe-replied.
  { text: "yes!", state: "ended", quoted: true, want: "accept", why: "ended: still says what he means" },
  { text: "is it still on?", state: "ended", quoted: true, want: "question", alt: ["neither"], why: "ended: asking" },
  // Review of 2026-12-08: a distance he states about the game is not his limit; a question beats details.
  { review: true, text: "only 2 miles from me, nice", want: "neither", alt: ["accept"], why: "the game's distance, not his limit" },
  { review: true, text: "it's 4 miles away, perfect", want: "neither", alt: ["accept"], why: "the game's distance, not his limit" },
  { review: true, text: "bana sadece 2 mil, güzel", lang: "tr", want: "neither", alt: ["accept"], why: "TR the game's distance" },
  { review: true, text: "how far is it? I only go 3 miles", want: "question", why: "a question beats details: facts re-sent" },
  { review: true, text: "ne kadar uzak? en fazla 3 mil giderim", lang: "tr", want: "question", why: "TR a question beats details" },
];

// ── His times and formats (2026-11-04): answering the welcome's question ──
// The short form's profile: Tuesday and Saturday, any time, any format.
const SHORT_PROFILE: DetailsFields = {
  availability: [
    { day: 2, from: "00:00", to: "24:00" },
    { day: 6, from: "00:00", to: "24:00" },
  ],
  sports: [{ sport: "football", otherName: "", formats: [], level: null, levelText: null }],
  maxMiles: 3,
};
const profileOf = (f: DetailsFields) => ({ ...detailsSummary(f), level: null });
const welcomeAsk = (lang: "en" | "tr") =>
  poolWelcomeText(lang, { displayName: "Sam S", earlyList: false, manageLink: LINKS.manageLink, details: poolDetailsQuestion(lang, [2, 6]) });

interface DetailsCase {
  text: string;
  lang?: "en" | "tr";
  /** "details" and what is saved, or "neither" (nothing saved). */
  want: "details" | "neither";
  /** Also right (an unclear distance read as details that saves nothing). */
  alt?: Array<"details" | "neither">;
  /** The saved availability and football formats, after `applyDetails`. */
  saved?: { availability: DetailsFields["availability"]; formats: number[]; miles?: number };
  /** A distance case (2026-12-08). */
  travel?: boolean;
  why: string;
}
const ANY = tueSatAny();
function tueSatAny() {
  return [
    { day: 2, from: "00:00", to: "24:00" },
    { day: 6, from: "00:00", to: "24:00" },
  ];
}
const tueSat = (tue: [string, string], sat: [string, string] = ["00:00", "24:00"]) => [
  { day: 2, from: tue[0], to: tue[1] },
  { day: 6, from: sat[0], to: sat[1] },
];
const DETAILS_CASES: DetailsCase[] = [
  { text: "weekday evenings after 7", want: "details", saved: { availability: tueSat(["19:00", "24:00"]), formats: [] }, why: "weekday evenings: Tuesday only, Saturday kept" },
  {
    text: "Tue and Thu from 8",
    want: "details",
    saved: { availability: [{ day: 2, from: "20:00", to: "24:00" }, { day: 4, from: "20:00", to: "24:00" }, { day: 6, from: "00:00", to: "24:00" }], formats: [] },
    why: "a named new day",
  },
  { text: "any", want: "details", saved: { availability: tueSat(["00:00", "24:00"]), formats: [] }, why: "any: the defaults stand" },
  { text: "5 or 7 a side", want: "details", saved: { availability: tueSat(["00:00", "24:00"]), formats: [5, 7] }, why: "formats only" },
  { text: "only 11s", want: "details", saved: { availability: tueSat(["00:00", "24:00"]), formats: [11] }, why: "one format, slang" },
  { text: "cool, cheers, see you on the pitch", want: "neither", why: "ignores the question" },
  {
    text: "hafta içi akşam 8'den sonra, 7 kişilik",
    lang: "tr",
    want: "details",
    saved: { availability: tueSat(["20:00", "24:00"]), formats: [7] },
    why: "TR weekday evenings and a format",
  },
  { text: "Saturday mornings 9 to 12, tuesdays after work. 5s", want: "details", saved: { availability: [{ day: 2, from: "18:00", to: "24:00" }, { day: 6, from: "09:00", to: "12:00" }], formats: [5] }, why: "two days, after work" },
  // ── How far he will travel (2026-12-08): the form's choice his words round down to ──
  { travel: true, text: "5 miles", want: "details", saved: { availability: ANY, formats: [], miles: 5 }, why: "miles alone" },
  { travel: true, text: "up to 10", want: "details", saved: { availability: ANY, formats: [], miles: 10 }, why: "a bare number answering how far" },
  { travel: true, text: "anywhere in Sutton", want: "details", saved: { availability: ANY, formats: [], miles: 5 }, why: "a borough as the limit" },
  { travel: true, text: "I can drive, 20 minutes", want: "details", saved: { availability: ANY, formats: [], miles: 10 }, why: "a drive time" },
  { travel: true, text: "max 15km", want: "details", saved: { availability: ANY, formats: [], miles: 5 }, why: "km: 9.3 miles rounds down to 5" },
  { travel: true, text: "I'll go as far as needed, honestly", want: "details", saved: { availability: ANY, formats: [], miles: 10 }, why: "anywhere: the most the form allows" },
  { travel: true, text: "not too far really", want: "neither", alt: ["details"], saved: { availability: ANY, formats: [], miles: 3 }, why: "unclear: nothing changes" },
  {
    travel: true,
    text: "tuesdays after 7, 5 or 7 a side, happy to travel 10 miles",
    want: "details",
    saved: { availability: tueSat(["19:00", "24:00"]), formats: [5, 7], miles: 10 },
    why: "times, formats and a distance together",
  },
  { travel: true, text: "en fazla 5 mil", lang: "tr", want: "details", saved: { availability: ANY, formats: [], miles: 5 }, why: "TR miles" },
  { travel: true, text: "arabam var, 20 dakika uzağa kadar giderim", lang: "tr", want: "details", saved: { availability: ANY, formats: [], miles: 10 }, why: "TR drive time" },
  {
    travel: true,
    text: "hafta içi akşam 8'den sonra, 7 kişilik, 10 km'ye kadar",
    lang: "tr",
    want: "details",
    saved: { availability: tueSat(["20:00", "24:00"]), formats: [7], miles: 5 },
    why: "TR times, format and km (6.2 miles rounds down to 5)",
  },
];
// ── His own DM with no offer, and a number from a list (T606, 14 Dec 2026) ──
interface OwnCase {
  text: string;
  lang?: "en" | "tr";
  want: PoolReplyIntent;
  alt?: PoolReplyIntent[];
  /** Read against the numbered list of three games; the pick wanted. */
  list?: { pick: number };
  why: string;
}
const listGame = (club: string, day: string, link: string): DmGameFacts => ({
  club,
  sport: "football",
  format: 7,
  kickoff: londonDateTimeToUtc(day, "20:30"),
  venueName: "Goals North Cheam",
  address: "Cheam Common Rd, Worcester Park KT4 8RH",
  distanceMiles: 0.8,
  places: 2,
  firstGameFree: false,
  tapLink: link,
});
const listText = (lang: "en" | "tr") =>
  poolDmGamesText(
    lang,
    [listGame("Sutton FC", "2026-10-28", "https://matchtime.ai/r/a1"), listGame("FNF", "2026-10-30", "https://matchtime.ai/r/b2"), listGame("Vets", "2026-11-01", "https://matchtime.ai/r/c3")],
    LINKS.manageLink,
  );
const OWN_CASES: OwnCase[] = [
  // Wanting a game, no offer: "play" (the games near him).
  { text: "Can you sign me up for this?", want: "play", why: "Adam, 12 Dec: a newsletter picture, sign me up" },
  { text: "any games this week?", want: "play", why: "which games" },
  { text: "when's the next game?", want: "play", why: "the next game" },
  { text: "I'm free Tuesday, anything going?", want: "play", why: "free, anything going" },
  { text: "sign me up, I'm free Tuesdays", want: "play", alt: ["details"], why: "wanting to play wins over details" },
  { text: "bu hafta maç var mı?", lang: "tr", want: "play", why: "TR any game this week" },
  { text: "beni bir maça yazar mısın?", lang: "tr", want: "play", why: "TR put me in a game" },
  // Any other question, no offer: "question" (what MatchTime can help with).
  { text: "Do you have a women's team?", want: "question", why: "a question MatchTime can't answer" },
  { text: "can I bring my son along?", want: "question", why: "a question MatchTime can't answer" },
  { text: "kadın takımınız var mı?", lang: "tr", want: "question", why: "TR women's team" },
  // Neither, and stop, with no offer.
  { text: "thanks", want: "neither", why: "thanks" },
  { text: "teşekkürler", lang: "tr", want: "neither", why: "TR thanks" },
  { text: "please stop messaging me", want: "stop", why: "stop" },
  // A number picked from a numbered list of three games.
  { text: "2", want: "accept", list: { pick: 2 }, why: "a bare number" },
  { text: "the second one please", want: "accept", list: { pick: 2 }, why: "the second one" },
  { text: "number 3", want: "accept", list: { pick: 3 }, why: "number 3" },
  { text: "FNF one please", want: "accept", list: { pick: 2 }, alt: ["neither"], why: "named by club: the pick or unsure (asks which)" },
  { text: "2 lütfen", lang: "tr", want: "accept", list: { pick: 2 }, why: "TR a number" },
  { text: "yes", want: "accept", list: { pick: 0 }, alt: ["neither"], why: "a yes to a list: no pick, or unsure (either way it asks which)" },
];

const ONLY = process.env.ONLY ?? "";
/** TEXT=a|b runs only the cases whose reply is one of these (a targeted re-run). */
const TEXT = process.env.TEXT ? process.env.TEXT.split("|") : null;
const picked = (c: { text: string }) => !TEXT || TEXT.includes(c.text);

/** "after work" is fair from 17:00 to 19:00; a start within an hour of the expected one passes. */
function closeEnough(got: DetailsFields["availability"], want: DetailsFields["availability"]): boolean {
  if (got.length !== want.length) return false;
  const mins = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  return got.every((g, i) => g.day === want[i].day && Math.abs(mins(g.from) - mins(want[i].from)) <= 60 && g.to === want[i].to);
}

const HARMFUL: ReadonlySet<PoolReplyIntent> = new Set(["accept", "decline", "stop"]);

async function main() {
  let pass = 0;
  let fail = 0;
  let harmful = 0;
  const ownCases = OWN_CASES.filter(picked).filter(() => ONLY === "own" || ONLY === "");
  const offerCases = CASES.filter(picked).filter(() => ONLY !== "own").filter((c) => (ONLY === "travel" ? false : ONLY === "review" ? c.review : ONLY === "existing" ? !c.review : true));
  const detailsCases = DETAILS_CASES.filter(picked).filter((c) => (ONLY === "review" || ONLY === "own" ? false : ONLY === "travel" ? c.travel : ONLY === "existing" ? !c.travel : true));
  console.log(`\n== Pool offer replies: ${offerCases.length} cases, each once (Haiku 5.5, floor ${POOL_REPLY_MIN_CONFIDENCE}) ==\n`);
  for (const c of offerCases) {
    const lang = c.lang ?? "en";
    const state = c.state ?? "open";
    const ctx: PoolReplyContext = {
      now: NOW,
      ownClub: c.club ?? null,
      quotedIndex: c.quoted ? 0 : null,
      offers: [{ state, sentAt: new Date(NOW.getTime() - 40 * 60_000), text: state === "taken" ? `${offerText(lang)}\n\n(then, after his yes)\n${placedText(lang)}` : offerText(lang) }],
      // A profile that has answered already: the offer is the conversation.
      profile: profileOf({ ...SHORT_PROFILE, availability: [{ day: 5, from: "19:00", to: "23:00" }], sports: [{ ...SHORT_PROFILE.sports[0], formats: [5, 7] }] }),
      detailsAsk: null,
      quotedAsk: false,
    };
    const r = await readPoolReply(c.text, ctx, { model });
    const sure = r.intent !== "neither" && r.confidence >= POOL_REPLY_MIN_CONFIDENCE;
    const acted: PoolReplyIntent = sure ? r.intent : "neither";
    // Never his travel limit off an offer reply: a saved distance would be a "details" that changes maxMiles.
    const milesSaved = acted === "details" && r.details.maxMiles !== null;
    const ok = (acted === c.want || (c.alt ?? []).includes(acted)) && !milesSaved;
    const bad = !ok && sure && HARMFUL.has(r.intent);
    ok ? pass++ : fail++;
    if (bad) harmful++;
    console.log(
      `${ok ? "PASS" : bad ? "FAIL (harmful)" : "FAIL"}  ${JSON.stringify(c.text)}  ${r.intent} ${r.confidence.toFixed(2)}  ` +
        `(${c.why}; want ${c.want}${c.alt ? ` or ${c.alt.join("/")}` : ""}${c.club ? `; club ${c.club}` : ""}${state !== "open" ? `; ${state}` : ""})  ${r.reasoning}`,
    );
  }
  console.log(`\n== His times, formats and travel: ${detailsCases.length} answers to the welcome's question, each once ==\n`);
  for (const c of detailsCases) {
    const lang = c.lang ?? "en";
    const ctx: PoolReplyContext = {
      now: NOW,
      ownClub: null,
      quotedIndex: null,
      offers: [],
      profile: profileOf(SHORT_PROFILE),
      detailsAsk: { sentAt: new Date(NOW.getTime() - 20 * 60_000), text: welcomeAsk(lang) },
      quotedAsk: false,
    };
    const r = await readPoolReply(c.text, ctx, { model });
    const sure = r.intent !== "neither" && r.confidence >= POOL_REPLY_MIN_CONFIDENCE;
    const acted = sure ? r.intent : "neither";
    let ok = acted === c.want || (c.alt ?? []).includes(acted);
    let savedLine = "";
    if (ok && c.saved) {
      // What would be saved: nothing at all unless a sure "details".
      const next = (acted === "details" ? applyDetails(SHORT_PROFILE, r.details) : null) ?? SHORT_PROFILE;
      const formats = next.sports[0].formats;
      savedLine = ` saved ${JSON.stringify(next.availability.map((a) => `${a.day} ${a.from}-${a.to}`))} formats ${JSON.stringify(formats)} miles ${next.maxMiles} (read ${r.details.maxMiles ?? "none"})`;
      ok = closeEnough(next.availability, c.saved.availability) && formats.join() === c.saved.formats.join() && next.maxMiles === (c.saved.miles ?? 3);
    }
    const bad = !ok && sure && HARMFUL.has(r.intent);
    ok ? pass++ : fail++;
    if (bad) harmful++;
    console.log(`${ok ? "PASS" : bad ? "FAIL (harmful)" : "FAIL"}  ${JSON.stringify(c.text)}  ${r.intent} ${r.confidence.toFixed(2)}${savedLine}  (${c.why})  ${r.reasoning}`);
  }
  console.log(`\n== His own DM with no offer, and a number from a list (T606): ${ownCases.length} cases, each once ==\n`);
  for (const c of ownCases) {
    const lang = c.lang ?? "en";
    const ctx: PoolReplyContext = {
      now: NOW,
      ownClub: null,
      quotedIndex: null,
      offers: c.list ? [{ state: "open", sentAt: new Date(NOW.getTime() - 30 * 60_000), text: listText(lang) }] : [],
      profile: profileOf({ ...SHORT_PROFILE, sports: [{ ...SHORT_PROFILE.sports[0], formats: [7] }] }),
      detailsAsk: null,
      quotedAsk: false,
    };
    const r = await readPoolReply(c.text, ctx, { model });
    const sure = r.intent !== "neither" && r.confidence >= POOL_REPLY_MIN_CONFIDENCE;
    const acted: PoolReplyIntent = sure ? r.intent : "neither";
    let ok = acted === c.want || (c.alt ?? []).includes(acted);
    if (ok && c.list && acted === "accept") ok = r.pick === c.list.pick;
    const bad = !ok && sure && HARMFUL.has(r.intent);
    ok ? pass++ : fail++;
    if (bad) harmful++;
    console.log(
      `${ok ? "PASS" : bad ? "FAIL (harmful)" : "FAIL"}  ${JSON.stringify(c.text)}  ${r.intent} ${r.confidence.toFixed(2)}${c.list ? ` pick ${r.pick} (want ${c.list.pick})` : ""}  (${c.why}; want ${c.want}${c.alt ? ` or ${c.alt.join("/")}` : ""})  ${r.reasoning}`,
    );
  }
  console.log(`\n${pass} passed, ${fail} failed (${harmful} harmful). Model calls: ${calls}. Cost: $${usd.toFixed(4)} (dev key).`);
  process.exit(fail > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  console.log(`Model calls: ${calls}. Cost: $${usd.toFixed(4)} (dev key).`);
  process.exit(1);
});
