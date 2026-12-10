/**
 * THE GROUP INVITE QUESTION, ANSWERED IN WORDS: THE READER (Kemal, 8 Dec
 * 2026: "typed yes should be allowed"). A small closed-answer reader,
 * shaped like `reply-reader.ts` and `pairing-reply.ts`. One plain task:
 * MatchTime asked one yes-or-no question about a club's WhatsApp group (to
 * a guest who played: would he like to join it; to an organiser: shall the
 * guest be sent the invite), and this is his private reply. Yes, no,
 * later (a guest's "not now", Kemal 8 Dec 2026: asked again after his next
 * game) or neither, with a confidence. An organiser cannot answer later:
 * his "not now" is a no, as it always was. When unsure between no and
 * later the reader picks no (Kemal, 8 Dec 2026 14:17): a polite "no thanks,
 * maybe another time" is a firm no; only a clear "not now" is later. Within
 * 24 hours of a guest's "not now" his next reply is read the same way, with
 * that earlier answer shown, so "actually no" or "actually yes" takes it
 * back (`guest-invite-reply.ts`).
 *
 * It decides nothing. `guest-invite-reply.ts` decides whether the DM may be
 * an answer at all (an open question, the message he answers) and acts
 * through the existing state machine (`answerAsPlayer`, `answerAsClub`), so
 * a yes is only HIS yes: the other side must still agree before any invite
 * goes. Every failure (no key, a failed or cut-off call, an answer off the
 * contract) is "neither" with no confidence, which changes nothing.
 *
 * WHAT THE MODEL SEES (privacy, pool plan section 6): who was asked (the
 * guest or an organiser), the club's name, the question (for the guest his
 * own DM as it was sent, with every link replaced by "<link>"; for an
 * organiser a fixed wording that names nobody), when it was sent, whether
 * he swipe-replied to it, the time now and his message. Never the guest's
 * name or number. Named in the pool source guard's `POOL_MODEL_READERS`.
 *
 * One Haiku 5.5 call per message (`HAIKU_CALL`, structured output, the
 * club's daily AI budget at the call site). No database here, so the paid
 * check (`scripts/live-check-guest-invite-reply.ts`) imports the exact
 * production prompt without Prisma.
 */
import { formatLondon } from "../london-time";
import { anthropicModel, extractJson, HAIKU_CALL, type ModelCall, type PipelineModel } from "../pipeline/llm";
import { HAIKU_SHORT_ANSWER_MAX_TOKENS } from "../models";
import { dmClassifierStubCall } from "../dm-classifier-stub";

export type InviteReplyAnswer = "yes" | "no" | "later" | "neither";
export const INVITE_REPLY_ANSWERS: readonly InviteReplyAnswer[] = ["yes", "no", "later", "neither"];

/** Below this a yes, a no or a later changes nothing (the house floor). */
export const INVITE_REPLY_MIN_CONFIDENCE = 0.8;

/** The model and thinking posture, pinned. Exported for the paid check. */
export const INVITE_REPLY_CALL: ModelCall = HAIKU_CALL;
const LABEL = "guest-invite-reply";
const REPLY_HEADER = "HIS REPLY:";

export const INVITE_REPLY_SYSTEM_PROMPT = `Someone sent MatchTime, a WhatsApp bot that runs football clubs' games, the private message under "${REPLY_HEADER}". Shortly before, MatchTime had asked him one question about a club's WhatsApp group. It is one of two questions:
- to a guest who played a game with the club: would he like to join the club's WhatsApp group, to hear about its future games?
- to an organiser of the club: a guest who played would like to join the group; shall MatchTime send them the invite?

Above his message you get the time now, who was asked, the club, the question with when it was sent, and whether he swipe-replied. When the guest already answered "not now", you also get that earlier answer and MatchTime's reply to it.

Say what his message answers to that question. Pick one:
- "yes": he wants it. Yes, sure, go on, please do, ok, a thumbs up, or a yes with thanks or a question ("yes please, how often do you play?").
- "no": he does not want it. No thanks, I'm fine, I'll pass, not for me, not interested, and a polite no with a vague softener on the end ("no thanks, maybe another time"). MatchTime never asks him again.
- "later": a guest clearly says not now and keeps the door open. Not now, maybe later, not at the moment, not yet, ask me another time, after Christmas. MatchTime asks him again after his next game. Only a guest can answer "later": from an organiser, "not now" or "not this one" is "no".
- "neither": anything else. Thanks on its own, a greeting, a question with no answer in it, a "maybe" or "let me think" that is still deciding, a message about a game (I'm in, I'm out, can't make Thursday), a request to stop MatchTime's messages, or anything about something else.

How to read it:
- Read the message as a whole. Typos and slang count ("ye go on", "nah ur alright"). Sarcasm is not a yes.
- "no" or "later": "later" is a clear "not now", about when: the message itself puts it off ("not now", "maybe later", "not yet", a time or a passing reason). "no" is about whether: a message that says no or no thanks stays a no when a vague "maybe another time" or "maybe one day" is added, because that is politeness, not a request to be asked again. When unsure between "no" and "later", pick "no".
- A "maybe" on its own, with no no and no time in it, is still deciding: neither.
- After his earlier "not now", his message is usually about MatchTime's reply to it. Only a clear change of mind answers: "actually yes, add me" is yes; "actually no, don't ask again" is no. Agreeing with the reply ("ok", "thanks", a thumbs up) is neither, never a yes. Saying not now again is later.
- A swipe-reply to the question, or to MatchTime's reply to his "not now", is about it. A plain message is about it unless its words are plainly about something else: MatchTime checked that nothing newer went to him.
- A no to a game ("can't make it Thursday", "I'm out") is not an answer about the group: neither. "No worries" and "no problem" are thanks, not a no.
- Turkish is as common as English: read it the same way.

Examples (English | Turkish):
yes: "yes" | "evet"; "yes please" | "evet lütfen"; "sure, add me" | "olur, ekle beni"; "go on then 👍" | "tamam"; "yeah why not" | "neden olmasın"; "yes, send it" (an organiser) | "evet, gönder"
no: "no thanks" | "hayır, sağ ol"; "I'm ok thanks" | "gerek yok, teşekkürler"; "not for me" | "bana göre değil"; "I'll pass" | "istemiyorum, sağ ol"; "no thanks, maybe another time" | "yok sağ ol, belki başka zaman"; "no, leave it" (an organiser) | "yok, gönderme"; "not now" (an organiser) | "şimdi değil" (an organiser)
later: "not now" | "şimdi değil"; "maybe later" | "belki sonra"; "not at the moment, thanks" | "şu an değil, sağ ol"; "ask me after Christmas" | "yılbaşından sonra sor"
after his earlier "not now": "actually yes, add me" is yes | "aslında evet, ekle beni" is yes; "actually no, don't ask again" is no | "yok, bir daha sorma" is no; "ok 👍" is neither | "tamam 👍" is neither
neither: "thanks" | "teşekkürler"; "how many are in the group?" | "grupta kaç kişi var?"; "maybe, let me think" | "bakarım, düşüneyim"; "I'm out on Thursday" | "perşembe yokum"; "no worries" | "sorun değil"; "stop messaging me" | "bana mesaj atmayın"; "who is this?" | "kimsin?"

Confidence is how sure you are, from 0 to 1. Below 0.8 MatchTime does nothing with it. What a mistake costs: a wrong "yes" passes on an agreement nobody gave (the other side must still agree before any invite goes); a wrong "later" asks again someone who said no; a wrong "no" closes the question for good; a wrong "neither" only leaves it open, the cheapest.

Answer with the JSON object only: {"answer": "yes", "no", "later" or "neither", "confidence": a number from 0 to 1, "reasoning": at most 100 characters}.`;

/** Structured output (`output_config.format`). */
export const INVITE_REPLY_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: {
    answer: { type: "string", enum: [...INVITE_REPLY_ANSWERS] },
    confidence: { type: "number" },
    reasoning: { type: "string" },
  },
  required: ["answer", "confidence", "reasoning"],
  additionalProperties: false,
};

export interface InviteReplyContext {
  now: Date;
  /** Who was asked: the guest, or one of the club's organisers. */
  role: "guest" | "organiser";
  club: string;
  /** The question as the model sees it (`inviteQuestionForModel`). */
  question: string;
  askedAt: Date;
  /** He swipe-replied to the question (or to MatchTime's reply to his
   *  "not now"). */
  quoted: boolean;
  /** He already answered "not now", within the take-back window (Kemal,
   *  8 Dec 2026): when, and MatchTime's reply to it as it was sent. */
  earlier?: { answer: "later"; at: Date; reply: string | null };
}

export interface InviteReplyReading {
  answer: InviteReplyAnswer;
  confidence: number;
  reasoning: string;
}

const when = (d: Date) => formatLondon(d, "EEE d MMM, HH:mm");
/** Every link, signed or not, is hidden from the model. */
const withoutLinks = (text: string) => text.replace(/https?:\/\/\S+/g, "<link>");

/**
 * The question as the model is shown it: the guest's own DM, links hidden;
 * for an organiser a fixed wording that names nobody (his notice names the
 * guest). (pure)
 */
export function inviteQuestionForModel(role: "guest" | "organiser", club: string, sentText: string | null): string {
  if (role === "guest" && sentText?.trim()) return withoutLinks(sentText).trim();
  if (role === "guest") return `Would you like to join ${club}'s WhatsApp group to hear about future games? Reply yes or no.`;
  return `A guest who played with ${club} would like to join the club's WhatsApp group. Shall I send them an invite? Reply yes or no.`;
}

export function buildInviteReplyUserTurn(text: string, ctx: InviteReplyContext): string {
  return [
    `Time now: ${when(ctx.now)} (London)`,
    `Asked to: ${ctx.role === "guest" ? "the guest who played" : "an organiser of the club"}`,
    `Club: ${ctx.club}`,
    `MatchTime's question, sent ${when(ctx.askedAt)}:\n${ctx.question.trim()}`,
    ...(ctx.earlier
      ? [
          `His earlier answer, ${when(ctx.earlier.at)}: not now`,
          ...(ctx.earlier.reply?.trim() ? [`MatchTime's reply to it:\n${withoutLinks(ctx.earlier.reply).trim()}`] : []),
        ]
      : []),
    `He swipe-replied to: ${ctx.quoted ? (ctx.earlier ? "the question or MatchTime's reply to his not now" : "the question") : "nothing (a plain message)"}`,
    `${REPLY_HEADER}\n${text.trim()}`,
  ].join("\n\n");
}

const NEITHER = (reasoning: string): InviteReplyReading => ({ answer: "neither", confidence: 0, reasoning });

/** The JSON contract, with the floor applied. Exported for unit tests. (pure) */
export function parseInviteReply(raw: string): InviteReplyReading {
  let obj: Record<string, unknown>;
  try {
    const parsed = extractJson(raw);
    if (!parsed || typeof parsed !== "object") return NEITHER("not an object");
    obj = parsed as Record<string, unknown>;
  } catch {
    return NEITHER("parse failed");
  }
  const answer = typeof obj.answer === "string" && (INVITE_REPLY_ANSWERS as readonly string[]).includes(obj.answer) ? (obj.answer as InviteReplyAnswer) : null;
  if (!answer) return NEITHER("no valid answer");
  const confidence = typeof obj.confidence === "number" && Number.isFinite(obj.confidence) ? Math.max(0, Math.min(1, obj.confidence)) : 0;
  const reasoning = typeof obj.reasoning === "string" ? obj.reasoning.slice(0, 200) : "";
  if (answer !== "neither" && confidence < INVITE_REPLY_MIN_CONFIDENCE) return { answer: "neither", confidence, reasoning: `[low-confidence forced] ${reasoning}` };
  return { answer, confidence, reasoning };
}

/**
 * TEST-ONLY seam, as the sibling DM readers have (`reply-reader.ts`): what
 * the model would have said, keyed by the reply body, read from a file.
 * Labels: "yes", "no", "later", "neither", or "low:<answer>" for an unsure
 * reading (confidence 0.5, below the floor); no mapping is "neither".
 * `e2e/helpers/live-llm.ts` refuses a live run that can see it.
 */
export const INVITE_REPLY_STUB_FILE_ENV = "MT_TEST_INVITE_REPLY_STUB_FILE";

function stubModel(env: NodeJS.ProcessEnv): PipelineModel | null {
  const call = dmClassifierStubCall(env[INVITE_REPLY_STUB_FILE_ENV], {
    label: LABEL,
    header: REPLY_HEADER,
    answer: (label) => {
      const low = label?.startsWith("low:") ?? false;
      const answer = low ? label!.slice(4) : (label ?? "neither");
      return JSON.stringify({ answer, confidence: low ? 0.5 : 1, reasoning: "invite-reply stub" });
    },
  });
  if (!call) return null;
  return {
    name: "invite-reply-stub",
    complete: async (req) => ({
      text: await call(req.system, req.user),
      stopReason: "end_turn",
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: 0 },
      costUsd: 0,
      ms: 0,
    }),
  };
}

function defaultModel(): PipelineModel | null {
  return stubModel(process.env) ?? (process.env.ANTHROPIC_API_KEY?.trim() ? anthropicModel() : null);
}

/**
 * Read his message, once. `deps.model` undefined uses the real model (or
 * the e2e stub), null asserts there is none. Never throws.
 */
export async function readInviteReply(text: string, ctx: InviteReplyContext, deps?: { model?: PipelineModel | null }): Promise<InviteReplyReading> {
  if (!text?.trim()) return NEITHER("empty reply");
  const model = deps?.model === undefined ? defaultModel() : deps.model;
  if (!model) return NEITHER("reader unavailable");
  try {
    const resp = await model.complete({
      ...INVITE_REPLY_CALL,
      system: INVITE_REPLY_SYSTEM_PROMPT,
      user: buildInviteReplyUserTurn(text, ctx),
      maxTokens: HAIKU_SHORT_ANSWER_MAX_TOKENS,
      schema: INVITE_REPLY_SCHEMA,
      label: LABEL,
    });
    const reading = parseInviteReply(resp.text);
    // The organiser side is unchanged: his "not now" was and stays a no.
    return ctx.role === "organiser" && reading.answer === "later" ? { ...reading, answer: "no" } : reading;
  } catch (err) {
    // FAIL SAFE: nothing answered, the question stays open.
    console.error(`[${LABEL}] model call failed:`, err instanceof Error ? err.message : "failed");
    return NEITHER("reader error");
  }
}
