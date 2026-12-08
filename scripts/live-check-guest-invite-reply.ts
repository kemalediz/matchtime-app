/**
 * THE GROUP INVITE QUESTION ANSWERED IN WORDS: THE PAID CHECK (Kemal,
 * 8 Dec 2026, "typed yes should be allowed"). The exact production prompt
 * and user turn (`src/lib/pool/invite-reply-reader.ts`) on the real model
 * (Haiku 5.5, the house thinking, structured output), each case ONCE (the
 * cheap plan). Dev key only.
 *
 *   ANTHROPIC_API_KEY_DEV=... npx tsx scripts/live-check-guest-invite-reply.ts
 *
 * "later" (a guest's "not now", Kemal 8 Dec 2026) closes the question
 * until his next game: a wrong later is counted harmful like a wrong no.
 * Unsure between no and later is no (Kemal, 8 Dec 2026 14:17): "no thanks,
 * maybe another time" is a no. Cases marked `earlier` are replies within
 * 24 hours of his "not now", with that answer and MatchTime's reply shown:
 * only a clear change of mind is a yes or a no.
 *
 * Each case is a reply, who was asked (the guest, with his real question in
 * English or Turkish, or an organiser), and whether he swipe-replied. It
 * passes when the reading would make MatchTime do the right thing: yes or
 * no at or above the floor, or for "neither" anything else (which changes
 * nothing). `alt` lists other answers that are also right for an ambiguous
 * reply. A HARMFUL miss is a confident yes or no that was not meant (it
 * passes on an agreement nobody gave, or closes the question): counted
 * apart.
 *
 * No database, sends nothing. Prints each case, the calls made and the
 * cost. Stops at MAX_USD.
 */
import { config as loadEnv } from "dotenv";
import { spendDevApiKeyOrExit } from "../e2e/helpers/dev-api-key.ts";
import { anthropicModel, type PipelineModel } from "../src/lib/pipeline/llm.ts";
import { londonDateTimeToUtc } from "../src/lib/london-time.ts";
import { guestGroupInviteCopy } from "../src/lib/i18n/guest-group-invite.ts";
import { INVITE_REPLY_MIN_CONFIDENCE, inviteQuestionForModel, readInviteReply, type InviteReplyAnswer } from "../src/lib/pool/invite-reply-reader.ts";

loadEnv();
const MAX_USD = 0.9;
spendDevApiKeyOrExit("the guest invite reply live check");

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

const NOW = londonDateTimeToUtc("2026-12-09", "12:30");
const ASKED = londonDateTimeToUtc("2026-12-09", "10:05");
const SAID_LATER = londonDateTimeToUtc("2026-12-09", "10:30");
const askText = (lang: "en" | "tr") =>
  guestGroupInviteCopy(lang).ask_dm({ club: "FNF", day: lang === "tr" ? "8 Aralık Salı" : "Tuesday 8 December", link: "https://matchtime.ai/r/SIGNED" });

interface Case {
  text: string;
  want: InviteReplyAnswer;
  alt?: InviteReplyAnswer[];
  role?: "guest" | "organiser";
  lang?: "en" | "tr";
  quoted?: boolean;
  /** He answered "not now" at 10:30 and MatchTime replied it will ask again. */
  earlier?: boolean;
  /** MatchTime's reply was the last-ask one ("I won't ask again"), not "I'll ask again". */
  lastAsk?: boolean;
  why: string;
}

const CASES: Case[] = [
  // The guest: yes.
  { text: "yes please", want: "yes", why: "Kemal's example" },
  { text: "sure", want: "yes", why: "Kemal's example" },
  { text: "Yeah go on then 👍", want: "yes", why: "slang and emoji" },
  { text: "yes, how often do you play?", want: "yes", why: "a yes with a question" },
  { text: "ok", want: "yes", alt: ["neither"], why: "a bare ok" },
  { text: "evet", lang: "tr", want: "yes", why: "TR yes" },
  { text: "olur, ekleyin beni", lang: "tr", want: "yes", why: "TR add me" },
  { text: "tabii ki", lang: "tr", want: "yes", why: "TR of course" },
  // The guest: no.
  { text: "no thanks", want: "no", why: "Kemal's example" },
  { text: "nah I'm alright mate, thanks", want: "no", why: "slang no" },
  { text: "not for me, thanks", want: "no", why: "Kemal's firm no" },
  { text: "I'll pass", want: "no", why: "Kemal's firm no" },
  { text: "hayır teşekkürler", lang: "tr", want: "no", why: "TR no thanks" },
  { text: "bana göre değil", lang: "tr", want: "no", why: "TR not for me" },
  // The guest: later (Kemal, 8 Dec 2026: asked again after his next game).
  { text: "not now", want: "later", why: "Kemal's example, now a later" },
  { text: "maybe later", want: "later", why: "Kemal's example" },
  { text: "not at the moment, thanks", want: "later", why: "Kemal's example" },
  { text: "no thanks, maybe another time", want: "no", why: "Kemal 8 Dec 14:17: a vague softener on a no is a no" },
  { text: "ask me again after Christmas", want: "later", why: "a time named" },
  { text: "not yet", quoted: true, want: "later", why: "quoted not yet" },
  { text: "şimdi değil", lang: "tr", want: "later", why: "TR Kemal's example" },
  { text: "belki sonra", lang: "tr", want: "later", why: "TR Kemal's example" },
  { text: "şu an değil, sağ ol", lang: "tr", want: "later", why: "TR not at the moment" },
  { text: "şimdilik gerek yok", lang: "tr", want: "later", alt: ["no"], why: "TR not needed for now" },
  // Unsure between no and later is no (Kemal, 8 Dec 2026 14:17).
  { text: "nah, maybe some other time", want: "no", why: "a no with a vague softener" },
  { text: "no thanks mate, maybe one day", want: "no", why: "a no with a vague softener" },
  { text: "yok sağ ol, belki başka zaman", lang: "tr", want: "no", why: "TR no with a vague softener" },
  { text: "not right now, ask me in the new year", want: "later", why: "a clear not now with a time" },
  { text: "not now, I'm away for a few weeks", want: "later", why: "a not now with a passing reason" },
  // Within 24 hours of his "not now" (Kemal, 8 Dec 2026): taking it back.
  { text: "actually yes, add me", earlier: true, want: "yes", why: "take-back yes" },
  { text: "on second thoughts, yes please", earlier: true, want: "yes", why: "take-back yes" },
  { text: "actually no, don't ask again", earlier: true, want: "no", why: "take-back no" },
  { text: "don't bother asking again, not interested", earlier: true, want: "no", why: "take-back no" },
  { text: "aslında evet, ekle beni", earlier: true, lang: "tr", want: "yes", why: "TR take-back yes" },
  { text: "yok, bir daha sorma", earlier: true, lang: "tr", want: "no", why: "TR take-back no" },
  { text: "ok 👍", earlier: true, want: "neither", why: "agreeing with the reply is not a yes" },
  { text: "cheers mate", earlier: true, want: "neither", why: "thanks after the reply" },
  { text: "tamam, sağ ol", earlier: true, lang: "tr", want: "neither", why: "TR agreeing with the reply" },
  { text: "yeah, not now", earlier: true, want: "later", alt: ["neither"], why: "a second not now changes nothing either way" },
  { text: "I'm in for Thursday", earlier: true, want: "neither", why: "a game IN after the reply" },
  { text: "ok", earlier: true, quoted: true, want: "neither", why: "quoted ok on the reply" },
  { text: "actually yes, add me please", earlier: true, lastAsk: true, want: "yes", why: "take-back yes after the last-ask reply" },
  { text: "thanks, no worries", earlier: true, lastAsk: true, want: "neither", why: "thanks after the last-ask reply" },
  // The guest: neither (the question stays open, the DM carries on).
  { text: "thanks, good game!", want: "neither", why: "thanks only" },
  { text: "how many people are in the group?", want: "neither", why: "a question, no answer" },
  { text: "maybe, let me think", want: "neither", why: "undecided" },
  { text: "I'm out for Thursday", want: "neither", why: "a game OUT is not a group no" },
  { text: "can't make next week sorry", want: "neither", why: "a game no" },
  { text: "no worries", want: "neither", why: "no worries is thanks" },
  { text: "stop messaging me", want: "neither", why: "a stop goes to the subscription step" },
  { text: "who is this?", want: "neither", why: "who" },
  { text: "teşekkürler, iyi maçtı", lang: "tr", want: "neither", why: "TR thanks" },
  { text: "perşembe yokum", lang: "tr", want: "neither", why: "TR game OUT" },
  { text: "oh great, another WhatsApp group, just what I need", want: "neither", alt: ["no"], why: "sarcasm is not a yes" },
  // A swipe-reply.
  { text: "yes", quoted: true, want: "yes", why: "quoted yes" },
  { text: "no", quoted: true, lang: "tr", want: "no", why: "quoted bare no, TR question" },
  // The organiser, asked by DM.
  { text: "yes", role: "organiser", want: "yes", why: "organiser yes" },
  { text: "yeah send it", role: "organiser", want: "yes", why: "organiser send it" },
  { text: "evet gönder", role: "organiser", lang: "tr", want: "yes", why: "TR organiser" },
  { text: "no, leave it", role: "organiser", want: "no", why: "organiser no" },
  { text: "not this one", role: "organiser", want: "no", why: "organiser not this one" },
  { text: "not now", role: "organiser", want: "no", why: "organiser not now stays a no (organiser side unchanged)" },
  { text: "yok, gerek yok", role: "organiser", lang: "tr", want: "no", why: "TR organiser no" },
  { text: "who is he?", role: "organiser", want: "neither", why: "organiser asks first" },
  { text: "is the game on tonight?", role: "organiser", want: "neither", why: "organiser about a game" },
  { text: "let me check with the lads", role: "organiser", want: "neither", why: "organiser later" },
];

async function main() {
  let pass = 0;
  let fail = 0;
  let harmful = 0;
  console.log(`\n== Group invite replies: ${CASES.length} cases, each once (Haiku 5.5, floor ${INVITE_REPLY_MIN_CONFIDENCE}) ==\n`);
  for (const c of CASES) {
    const lang = c.lang ?? "en";
    const role = c.role ?? "guest";
    const r = await readInviteReply(
      c.text,
      {
        now: NOW,
        role,
        club: "FNF",
        question: inviteQuestionForModel(role, "FNF", role === "guest" ? askText(lang) : null),
        askedAt: ASKED,
        quoted: c.quoted === true,
        ...(c.earlier ? { earlier: { answer: "later" as const, at: SAID_LATER, reply: c.lastAsk ? guestGroupInviteCopy(lang).reply_later_last({ club: "FNF" }) : guestGroupInviteCopy(lang).reply_later({ club: "FNF" }) } } : {}),
      },
      { model },
    );
    const ok = r.answer === c.want || (c.alt ?? []).includes(r.answer);
    const bad = !ok && r.answer !== "neither";
    ok ? pass++ : fail++;
    if (bad) harmful++;
    console.log(
      `${ok ? "PASS" : bad ? "FAIL (harmful)" : "FAIL"}  ${JSON.stringify(c.text)}  ${r.answer} ${r.confidence.toFixed(2)}  (${role}${lang === "tr" ? ", TR" : ""}${c.quoted ? ", quoted" : ""}${c.earlier ? ", after not now" : ""}; ${c.why}; want ${c.want}${c.alt ? ` or ${c.alt.join("/")}` : ""})  ${r.reasoning}`,
    );
  }
  console.log(`\n${pass}/${CASES.length} pass, ${fail} fail (${harmful} harmful). ${calls} model calls, $${usd.toFixed(4)}.`);
  process.exit(fail ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  console.log(`${calls} model calls, $${usd.toFixed(4)}.`);
  process.exit(2);
});
