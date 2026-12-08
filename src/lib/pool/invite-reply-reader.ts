/**
 * THE GROUP INVITE QUESTION, ANSWERED IN WORDS: THE READER (Kemal, 8 Dec
 * 2026: "typed yes should be allowed"). A small closed-answer reader,
 * shaped like `reply-reader.ts` and `pairing-reply.ts`. One plain task:
 * MatchTime asked one yes-or-no question about a club's WhatsApp group (to
 * a guest who played: would he like to join it; to an organiser: shall the
 * guest be sent the invite), and this is his private reply. Yes, no, or
 * neither, with a confidence.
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

export type InviteReplyAnswer = "yes" | "no" | "neither";
export const INVITE_REPLY_ANSWERS: readonly InviteReplyAnswer[] = ["yes", "no", "neither"];

/** Below this a yes or a no changes nothing (the house floor). */
export const INVITE_REPLY_MIN_CONFIDENCE = 0.8;

/** The model and thinking posture, pinned. Exported for the paid check. */
export const INVITE_REPLY_CALL: ModelCall = HAIKU_CALL;
const LABEL = "guest-invite-reply";
const REPLY_HEADER = "HIS REPLY:";

export const INVITE_REPLY_SYSTEM_PROMPT = `Someone sent MatchTime, a WhatsApp bot that runs football clubs' games, the private message under "${REPLY_HEADER}". Shortly before, MatchTime had asked him one yes-or-no question about a club's WhatsApp group. It is one of two questions:
- to a guest who played a game with the club: would he like to join the club's WhatsApp group, to hear about its future games?
- to an organiser of the club: a guest who played would like to join the group; shall MatchTime send them the invite?

Above his message you get the time now, who was asked, the club, the question with when it was sent, and whether he swipe-replied to it.

Say whether his message answers that question. Pick one:
- "yes": he says yes. Yes, sure, go on, please do, ok, a thumbs up, or a yes with thanks or a question ("yes please, how often do you play?").
- "no": he says no. No thanks, not now, I'm fine, I'll pass, not for me.
- "neither": anything else. Thanks on its own, a greeting, a question with no answer in it, maybe or later, a message about a game (I'm in, I'm out, can't make Thursday), a request to stop MatchTime's messages, or anything about something else.

How to read it:
- Read the message as a whole. Typos and slang count ("ye go on", "nah ur alright"). Sarcasm is not a yes.
- A swipe-reply to the question is about it. A plain message is about it unless its words are plainly about something else: MatchTime checked that the question is the newest message it sent him.
- A no to a game ("can't make it Thursday", "I'm out") is not a no to the group: "neither". "No worries" and "no problem" are thanks, not a no.
- Turkish is as common as English: read it the same way.

Examples (English | Turkish):
yes: "yes" | "evet"; "yes please" | "evet lütfen"; "sure, add me" | "olur, ekle beni"; "go on then 👍" | "tamam"; "yeah why not" | "neden olmasın"; "yes, send it" (an organiser) | "evet, gönder"
no: "no thanks" | "hayır, sağ ol"; "not now" | "şimdi değil"; "I'm ok thanks" | "gerek yok, teşekkürler"; "no, leave it" (an organiser) | "yok, gönderme"
neither: "thanks" | "teşekkürler"; "how many are in the group?" | "grupta kaç kişi var?"; "maybe later" | "belki sonra"; "I'm out on Thursday" | "perşembe yokum"; "no worries" | "sorun değil"; "stop messaging me" | "bana mesaj atmayın"; "who is this?" | "kimsin?"

Confidence is how sure you are, from 0 to 1. Below 0.8 MatchTime does nothing with it. A wrong "yes" passes on an agreement nobody gave (the other side must still agree before any invite goes), a wrong "no" closes the question for good, and a wrong "neither" only leaves it open, the cheapest mistake.

Answer with the JSON object only: {"answer": "yes", "no" or "neither", "confidence": a number from 0 to 1, "reasoning": at most 100 characters}.`;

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
  /** He swipe-replied to the question. */
  quoted: boolean;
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
    `He swipe-replied to: ${ctx.quoted ? "the question" : "nothing (a plain message)"}`,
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

function defaultModel(): PipelineModel | null {
  return process.env.ANTHROPIC_API_KEY?.trim() ? anthropicModel() : null;
}

/**
 * Read his message, once. `deps.model` undefined uses the real model, null
 * asserts there is none. Never throws.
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
    return parseInviteReply(resp.text);
  } catch (err) {
    // FAIL SAFE: nothing answered, the question stays open.
    console.error(`[${LABEL}] model call failed:`, err instanceof Error ? err.message : "failed");
    return NEITHER("reader error");
  }
}
