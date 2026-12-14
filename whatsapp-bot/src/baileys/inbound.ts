/**
 * One inbound Baileys message, flattened into something the rest of the
 * bot can read without knowing what a protobuf is.
 *
 * ── The contrast worth appreciating ─────────────────────────────────
 * `wa-read.ts` exists because whatsapp-web.js's injected page code turns
 * `msg.body`, `msg.from` and `msg.id` into THROWING GETTERS when the live
 * WhatsApp Web build moves underneath it, and an unguarded read took the
 * whole message with it (`MDs/whatsapp-layer-independent-audit-2026-08-30.md`).
 * There is nothing like that here. A Baileys `WAMessage` is a decoded
 * protobuf: plain data, already in this process, with nothing to be out of
 * step with. The defensive reads are gone because the hazard is gone.
 *
 * What replaces them are two much smaller hazards, both real:
 *
 *   1. `normalizeMessageContent` must run BEFORE `getContentType`. An
 *      ephemeral, view-once, device-sent or caption-wrapped message hides
 *      the real content one level down, and without the unwrap a perfectly
 *      ordinary "in" typed in a disappearing-messages group reads as an
 *      unknown type and is silently dropped.
 *   2. Protobuf numbers are `Long`, not `number`. `messageTimestamp` and
 *      `fileLength` both are. `String(long)` and `long > x` do not do what
 *      they look like they do.
 *
 * ── Type names ──────────────────────────────────────────────────────
 * The `type` field deliberately reuses whatsapp-web.js's vocabulary
 * (`chat`, `ptt`, `audio`, `image`, `video`, `document`, `sticker`). The
 * DM nudge in `index.ts` already switches on exactly those strings, so one
 * classifier serves both drivers and the cutover does not need to touch it.
 */
import { getContentType, normalizeMessageContent } from "baileys";
import type { WAMessage, WAMessageKey } from "baileys";
import { isGroupJid } from "./jid.js";
import { readSecretEncrypted } from "./message-change.js";

export interface MappedInbound {
  /** The bare WhatsApp id. Always present; this is not whatsapp-web.js. */
  id: string;
  /** The whole key, kept because a reaction cannot be sent without it. */
  key: WAMessageKey;
  chatJid: string;
  /** Who sent it: `participant` in a group, `remoteJid` in a DM. */
  senderJid: string | null;
  isGroup: boolean;
  fromMe: boolean;
  /** whatsapp-web.js's type vocabulary, so one classifier serves both. */
  type: string;
  /** Text, or a media caption, trimmed. Empty for captionless media. */
  body: string;
  hasMedia: boolean;
  /** The sender's self-set profile name, or null. */
  pushName: string | null;
  /** Unix seconds. Normalised out of a protobuf Long. */
  timestampSec: number;
  /** Raw mentioned JIDs. Names are NOT resolved here; see mentions.ts. */
  mentionedJids: string[];
  /**
   * The message this one replies to (a WhatsApp reply), off `contextInfo`
   * (2026-10-16): its id, who sent it (raw JID) and its text or caption.
   * Absent when the message is not a reply.
   */
  quoted?: { id: string | null; participant: string | null; text: string };
}

/**
 * A protobuf `Long`, a number, or nothing, as a number.
 *
 * `fileLength` and `messageTimestamp` are `Long` in practice, and a `Long`
 * compares and stringifies to something that is not the value.
 */
export function toNumber(v: unknown): number {
  if (typeof v === "number") return v;
  if (v && typeof (v as { toNumber?: unknown }).toNumber === "function") {
    return (v as { toNumber: () => number }).toNumber();
  }
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Media node shapes we read a caption and a mimetype off. */
interface MediaNode {
  caption?: string | null;
  mimetype?: string | null;
  ptt?: boolean | null;
}

/**
 * Map one message, or null if there is nothing here worth forwarding.
 *
 * Returns null for: a message that failed to decrypt (no content), a
 * message with no id, an empty or whitespace-only text, and every content
 * type this phase does not handle (reactions, which arrive on their own
 * event; protocol messages, which are edits and deletes; polls,
 * locations). Those are later phases and must not be mistaken for text. A
 * shared contact card is mapped, as type "vcard" (2026-11-17).
 *
 * Never throws. A malformed message is worth dropping; it is not worth
 * taking the upsert handler down, which would drop the rest of the batch
 * with it.
 */
export function mapInboundMessage(msg: WAMessage): MappedInbound | null {
  try {
    const key = msg?.key;
    const id = key?.id;
    const chatJid = key?.remoteJid;
    if (!id || !chatJid) return null;

    // The unwrap comes first. See the header.
    const content = normalizeMessageContent(msg.message);
    if (!content) return null;
    const contentType = getContentType(content);
    if (!contentType) return null;
    // `proto.IMessage` has a named field per content type and no index
    // signature, while `getContentType` hands us the name as a string.
    // One cast here beats one per lookup.
    const bag = content as unknown as Record<string, unknown>;

    const isGroup = isGroupJid(chatJid);
    const base = {
      id,
      key,
      chatJid,
      senderJid: key.participant || (isGroup ? null : chatJid),
      isGroup,
      fromMe: key.fromMe === true,
      pushName: msg.pushName?.trim() || null,
      timestampSec: toNumber(msg.messageTimestamp),
      mentionedJids: readMentions(bag, contentType),
      ...readQuoted(bag, contentType),
    };

    if (contentType === "conversation" || contentType === "extendedTextMessage") {
      const raw =
        contentType === "conversation" ? content.conversation : content.extendedTextMessage?.text;
      const body = (raw || "").trim();
      // An empty text is a shape we do not understand, not a message.
      if (!body) return null;
      return { ...base, type: "chat", body, hasMedia: false };
    }

    // A SHARED CONTACT CARD (2026-11-17): its vCard is the message's text,
    // cut to the lines the server reads (`compactVcard`), type "vcard".
    // The server holds an organiser's card for his "add him for tonight"
    // and refuses anyone else's, as it always refused a card's text.
    if (contentType === "contactMessage" || contentType === "contactsArrayMessage") {
      const body = contactCardsText(bag, contentType);
      if (!body) return null;
      return { ...base, type: "vcard", body, hasMedia: false };
    }

    const type = mediaTypeName(contentType, bag);
    if (!type) return null;

    const node = bag[contentType] as MediaNode | undefined;
    return { ...base, type, body: (node?.caption || "").trim(), hasMedia: true };
  } catch {
    // Total, deliberately. One odd message must not cost the batch.
    return null;
  }
}

/** The vCard lines the server reads: the envelope, the name and the numbers.
 *  Everything else on a card (a photo, an email, an address) never leaves
 *  the Pi. Folded lines are unfolded first. Empty for no card. */
export function compactVcard(vcard: string | null | undefined): string {
  if (typeof vcard !== "string") return "";
  const KEEP = new Set(["BEGIN", "VERSION", "N", "FN", "TEL", "END"]);
  const lines = vcard
    .replace(/\r\n?/g, "\n")
    .replace(/\n[ \t]/g, "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => {
      const head = l.slice(0, Math.max(0, l.indexOf(":"))).split(";")[0];
      return KEEP.has(head.slice(head.lastIndexOf(".") + 1).toUpperCase());
    });
  return lines.some((l) => /^BEGIN:VCARD/i.test(l)) ? lines.join("\n").slice(0, 2000) : "";
}

/** Every card a contact message carries, compacted, one after the other. */
function contactCardsText(content: Record<string, unknown>, contentType: string): string {
  if (contentType === "contactMessage") return compactVcard((content.contactMessage as { vcard?: string | null } | undefined)?.vcard);
  const list = (content.contactsArrayMessage as { contacts?: Array<{ vcard?: string | null }> | null } | undefined)?.contacts ?? [];
  return list
    .map((c) => compactVcard(c?.vcard))
    .filter(Boolean)
    .join("\n")
    .slice(0, 4000);
}

/** whatsapp-web.js's name for this media type, or null if we skip it. */
function mediaTypeName(contentType: string, content: Record<string, unknown>): string | null {
  switch (contentType) {
    case "audioMessage":
      // whatsapp-web.js called a voice note "ptt" and ordinary audio
      // "audio", and the DM nudge in index.ts switches on both.
      return (content.audioMessage as MediaNode | undefined)?.ptt ? "ptt" : "audio";
    case "imageMessage":
      return "image";
    case "videoMessage":
    case "ptvMessage": // a round video note
      return "video";
    case "documentMessage":
      return "document";
    case "stickerMessage":
      return "sticker";
    default:
      return null;
  }
}

/**
 * The mentioned JIDs, raw.
 *
 * Deliberately NOT resolved to names here. `mentions.ts` measured what
 * happens when the Pi pastes a mentioned person's pushname into the
 * analyser's input: "@Shahrokh Sutton Football Club" arrived as "@DC" and
 * a real drop was classified as noise. The raw token travels, and the
 * server checks any name against the org roster.
 */
function readMentions(content: Record<string, unknown>, contentType: string): string[] {
  const node = content[contentType] as { contextInfo?: { mentionedJid?: string[] | null } } | undefined;
  const list = node?.contextInfo?.mentionedJid;
  return Array.isArray(list) ? list.filter((j): j is string => typeof j === "string") : [];
}

/**
 * The message a reply quotes, off the content node's `contextInfo`:
 * `stanzaId` (its id), `participant` (its sender) and `quotedMessage`
 * (its text, or a media caption). Nothing when the message is not a reply.
 */
function readQuoted(content: Record<string, unknown>, contentType: string): { quoted?: MappedInbound["quoted"] } {
  const ctx = (content[contentType] as { contextInfo?: Record<string, unknown> | null } | undefined)?.contextInfo;
  if (!ctx) return {};
  const id = typeof ctx.stanzaId === "string" && ctx.stanzaId ? ctx.stanzaId : null;
  const participant = typeof ctx.participant === "string" && ctx.participant ? ctx.participant : null;
  const qm = ctx.quotedMessage as Record<string, { text?: unknown; caption?: unknown } | string | undefined> | null | undefined;
  let text = "";
  if (qm) {
    if (typeof qm.conversation === "string") text = qm.conversation;
    else {
      for (const node of Object.values(qm)) {
        if (node && typeof node === "object") {
          // A quoted contact card is its vCard (2026-11-17): "add him for
          // tonight" swipe-replied to the card names the card's person.
          const vcard = (node as { vcard?: unknown }).vcard;
          const card = typeof vcard === "string" ? compactVcard(vcard) : "";
          const v = typeof node.text === "string" ? node.text : typeof node.caption === "string" ? node.caption : card;
          if (v) {
            text = v;
            break;
          }
        }
      }
    }
  }
  if (!id && !qm) return {};
  return { quoted: { id, participant, text: text.trim() } };
}

/**
 * Why `mapInboundMessage` returned null for this message, in words, for
 * the log line the driver writes for EVERY upsert.
 *
 * Nothing that arrives may disappear without a line: whether messages
 * sent while the bot was down come back, and as which upsert type, is the
 * measurement Phase 5 depends on (plan §2.15), and a message that was
 * received but not handed up has to be countable in that measurement.
 * Never throws.
 */
export function skipReason(msg: WAMessage): string {
  try {
    if (!msg?.message) {
      const stub = (msg as { messageStubType?: unknown })?.messageStubType;
      return stub
        ? `a system notice (stub type ${String(stub)})`
        : "no content (a stub, or a message that failed to decrypt)";
    }
    const content = normalizeMessageContent(msg.message);
    const type = content ? getContentType(content) : undefined;
    if (!type) return "no content type";
    if (type === "reactionMessage") return "a reaction (handled on messages.reaction)";
    if (type === "protocolMessage") return "a protocol message (an edit, a delete or a key share)";
    if (type.startsWith("poll")) return `${type} (polls are Phase 4)`;
    // An encrypted edit (T600): its type only, a bounded set, so the
    // per-outcome tally stays small. The driver adds the target id.
    if (type === "secretEncryptedMessage") {
      const secret = readSecretEncrypted(msg);
      return `${type} (secretEncType=${secret?.encType ?? "unreadable"}) is not a type this bot reads`;
    }
    if (type === "conversation" || type === "extendedTextMessage") return "an empty text";
    return `${type} is not a type this bot reads`;
  } catch {
    return "unreadable";
  }
}
