/**
 * A delete for everyone, or an edit, read off the protocol message that
 * carries it (2026-11-15).
 *
 * WhatsApp sends both as a `protocolMessage` (Baileys 7.0.0-rc14,
 * `Utils/process-message.js`):
 *
 *   REVOKE        `protocolMessage.key.id` is the deleted message. The
 *                 notice's own sender is whoever deleted it, which in a
 *                 group can be an ADMIN deleting somebody else's message.
 *   MESSAGE_EDIT  `protocolMessage.key.id` is the edited message. It usually
 *                 arrives inside an `editedMessage` wrapper, which
 *                 `normalizeMessageContent` peels.
 *
 * AN EDIT: which message was edited, its NEW words (the text, or a media
 * caption) and when WhatsApp made it (round 14). The server puts the new
 * words in place of the stored ones; the message itself is analysed once,
 * as the Pi had it, and never again.
 *
 * A MERGED EDIT: after a reconnect Baileys can merge an edit into the
 * original's own upsert (`Utils/event-buffer.js`), so the original arrives
 * as `editedMessage` holding the NEW content itself. That is not a change
 * but the message as it arrived (`isMergedEdit`), handed up as any message
 * is, plus an edit tombstone. KNOWN LIMIT: Baileys merges an edit, and can
 * apply a delete to a buffered original, with no author check, so a forged
 * edit or delete merged this way (a modified client; official clients do
 * not send one) cannot be told apart.
 *
 * `mapInboundMessage` still returns null for both: neither is ever handed
 * up as a chat message, so an edit is never analysed. The driver reads this
 * first and hands the change up on its own event.
 *
 * Pure and total: a malformed notice is null, never a throw.
 */
import { normalizeMessageContent, proto } from "baileys";
import type { WAMessage } from "baileys";

export interface ReadMessageChange {
  kind: "revoke" | "edit";
  chatJid: string;
  targetId: string;
  /** An edit's new words, trimmed; absent when it has none (a sticker). */
  text?: string;
  /** An edit's own time (ms): the protocol message's, else the notice's. */
  editedAt?: number;
}

/** PURE. The words of an edit's new content: its text, or a media caption. */
function editedWords(edited: proto.IMessage | null | undefined): string | null {
  const content = normalizeMessageContent(edited ?? undefined);
  if (!content) return null;
  if (typeof content.conversation === "string" && content.conversation.trim()) return content.conversation.trim();
  for (const node of Object.values(content as Record<string, unknown>)) {
    if (!node || typeof node !== "object") continue;
    const n = node as { text?: unknown; caption?: unknown };
    const v = typeof n.text === "string" ? n.text : typeof n.caption === "string" ? n.caption : "";
    if (v.trim()) return v.trim();
  }
  return null;
}

/** A protobuf Long, a number or a string, as a number; 0 when none. */
function asNumber(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") return Number(v) || 0;
  if (v && typeof (v as { toNumber?: () => number }).toNumber === "function") return (v as { toNumber: () => number }).toNumber();
  return 0;
}

/** PURE. An original Baileys merged its edit into: `editedMessage` around the new content, not around an edit notice. */
export function isMergedEdit(msg: WAMessage): boolean {
  const inner = (msg?.message as { editedMessage?: { message?: proto.IMessage | null } | null } | null | undefined)?.editedMessage?.message;
  return !!inner && !inner.protocolMessage;
}

/** A WhatsApp message id: never '@', never a space (`group-history-bundle.ts`). */
const PLAUSIBLE_ID = /^[0-9A-Za-z._:-]{8,64}$/;

export function readMessageChange(msg: WAMessage): ReadMessageChange | null {
  try {
    const chatJid = msg?.key?.remoteJid;
    if (!chatJid) return null;
    const protocol = normalizeMessageContent(msg.message ?? undefined)?.protocolMessage;
    if (!protocol) return null;
    const targetId = protocol.key?.id;
    if (typeof targetId !== "string" || !PLAUSIBLE_ID.test(targetId)) return null;
    // `type` is an enum whose zero is REVOKE, so an unset type decodes as
    // one; the key naming a message is what makes it a real delete.
    const type = protocol.type ?? proto.Message.ProtocolMessage.Type.REVOKE;
    if (type === proto.Message.ProtocolMessage.Type.REVOKE) return { kind: "revoke", chatJid, targetId };
    if (type === proto.Message.ProtocolMessage.Type.MESSAGE_EDIT) {
      const text = editedWords(protocol.editedMessage);
      const editedAt = asNumber(protocol.timestampMs) || asNumber(msg.messageTimestamp) * 1000;
      return { kind: "edit", chatJid, targetId, ...(text ? { text } : {}), ...(editedAt > 0 ? { editedAt } : {}) };
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * An encrypted edit, as far as the bot can read it (14 Dec 2026, T600).
 *
 * WhatsApp can send an edit as `secretEncryptedMessage` instead of a
 * `protocolMessage`: `{ targetMessageKey, encPayload, encIv, secretEncType }`,
 * with `secretEncType` one of UNKNOWN (0), EVENT_EDIT (1) or MESSAGE_EDIT (2)
 * (`WAProto.proto`, Baileys 7.0.0-rc14). The new content is AES-GCM
 * encrypted with a key derived from the ORIGINAL message's
 * `messageContextInfo.messageSecret`, as poll votes and event responses are.
 * Baileys rc14 ships the proto but no decrypt for it and emits no decrypted
 * edit, and the bot keeps no player message's secret (`sent-store.ts` and
 * `poll-store.ts` hold only what WE sent), so it cannot be read as an edit.
 *
 * This reads only what is in the clear, for the log line: its type and
 * which message it edits. Never the payload. Pure and total.
 */
export interface ReadSecretEncrypted {
  /** MESSAGE_EDIT, EVENT_EDIT or UNKNOWN; `type <n>` for a number this proto does not name. */
  encType: string;
  /** The edited message's id, or null when it names none plausibly. */
  targetId: string | null;
  /** Whether the edited message was the bot's own; null when unknown. */
  targetFromMe: boolean | null;
}

export function readSecretEncrypted(msg: WAMessage): ReadSecretEncrypted | null {
  try {
    const secret = normalizeMessageContent(msg?.message ?? undefined)?.secretEncryptedMessage;
    if (!secret) return null;
    const raw = secret.secretEncType ?? proto.Message.SecretEncryptedMessage.SecretEncType.UNKNOWN;
    const n = asNumber(raw);
    const named = proto.Message.SecretEncryptedMessage.SecretEncType[n];
    const encType = typeof named === "string" ? named : `type ${n}`;
    const target = secret.targetMessageKey;
    const id = target?.id;
    const targetId = typeof id === "string" && PLAUSIBLE_ID.test(id) ? id : null;
    const targetFromMe = targetId && typeof target?.fromMe === "boolean" ? target.fromMe : null;
    return { encType, targetId, targetFromMe };
  } catch {
    return null;
  }
}
