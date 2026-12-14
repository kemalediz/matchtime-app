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
import { aesDecryptGCM, hmacSign, jidNormalizedUser, normalizeMessageContent, proto } from "baileys";
import type { WAMessage } from "baileys";
import type { StoredMessageSecret } from "./message-secrets.js";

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
 * edit. Since T606 the bot keeps each member message's secret for 7 days
 * (`message-secrets.ts`) and `decryptSecretEdit` below reads the edit.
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

/**
 * A member message's technical key, for the 7-day store (T606): its id,
 * chat, author spellings (device-free) and `messageContextInfo.messageSecret`.
 * Null for our own message, a message with no secret, and anything that
 * cannot be edited into words MatchTime reads: only a text, or a picture,
 * video or document WITH a caption, is kept (T606 review: keeps the store
 * small). Never its words. Pure and total.
 */
export function readMessageSecret(
  msg: WAMessage,
): { id: string; chat: string; senders: string[]; secret: Uint8Array } | null {
  try {
    const key = msg?.key;
    const id = key?.id;
    const chat = key?.remoteJid;
    if (!id || !chat || key.fromMe) return null;
    const content = normalizeMessageContent(msg.message ?? undefined);
    if (!content || !isEditable(content)) return null;
    const secret = msg.message?.messageContextInfo?.messageSecret ?? content.messageContextInfo?.messageSecret;
    if (!secret || secret.length === 0) return null;
    const isGroup = chat.endsWith("@g.us");
    const senders = authorSpellings(isGroup ? [key.participant, key.participantAlt] : [key.remoteJid, key.remoteJidAlt]);
    if (senders.length === 0) return null;
    return { id, chat, senders, secret: new Uint8Array(secret) };
  } catch {
    return null;
  }
}

/** PURE. A text, or media with a caption: the messages whose edit has words. */
function isEditable(content: proto.IMessage): boolean {
  if (content.protocolMessage || content.secretEncryptedMessage) return false;
  if (typeof content.conversation === "string" && content.conversation.trim()) return true;
  if (content.extendedTextMessage?.text?.trim()) return true;
  for (const media of [content.imageMessage, content.videoMessage, content.documentMessage]) {
    if (media?.caption?.trim()) return true;
  }
  return false;
}

/** Device-free, deduplicated JIDs: the spellings an author can go by. */
function authorSpellings(jids: Array<string | null | undefined>): string[] {
  const out: string[] = [];
  for (const j of jids) {
    if (!j) continue;
    const n = jidNormalizedUser(j);
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

export type DecryptSecretEditResult =
  | { ok: true; message: WAMessage }
  | { ok: false; reason: "not-an-edit" | "no-secret" | "decrypt-failed" };

/** The use-case labels WhatsApp derives an edit's key with (as whatsmeow's `msgsecret.go` names them). */
const EDIT_LABEL: Record<number, string> = {
  [proto.Message.SecretEncryptedMessage.SecretEncType.MESSAGE_EDIT]: "Message Edit",
  [proto.Message.SecretEncryptedMessage.SecretEncType.EVENT_EDIT]: "Event Edit",
};

/**
 * An encrypted edit, decrypted, as the ordinary edit notice the bot already
 * reads (T606): the same message with its key, its content replaced by a
 * `protocolMessage` MESSAGE_EDIT naming the target, so `readMessageChange`
 * and the driver's change path handle it exactly as a plain edit. One path.
 *
 * The key is derived as Baileys' `decryptPollVote` derives a vote's, with
 * the edit's label: HKDF-SHA256 (HMAC extract under a zero salt, one expand
 * block) over the original's secret, info = original id + original author
 * + editor + label; then AES-256-GCM, tag appended. WhatsApp names authors
 * by LID or by phone depending on the chat, so each spelling is tried and
 * the GCM tag says which (if any) is right. An edit whose sender is not the
 * original's author is refused before any try (every group member holds
 * the secret, so only the authenticated sender makes it the author's); a
 * wrong key or a tampered payload fails the tag. All fail closed. No AAD is
 * used for edits (whatsmeow); the poll-style AAD is tried after, as a
 * harmless fallback the tag also checks.
 *
 * Never throws, and the result carries the new content only, never the key.
 */
export function decryptSecretEdit(
  msg: WAMessage,
  lookup: (id: string | null | undefined) => StoredMessageSecret | undefined,
): DecryptSecretEditResult {
  try {
    const enc = normalizeMessageContent(msg?.message ?? undefined)?.secretEncryptedMessage;
    if (!enc) return { ok: false, reason: "not-an-edit" };
    const label = EDIT_LABEL[asNumber(enc.secretEncType)];
    if (!label) return { ok: false, reason: "not-an-edit" };
    const target = enc.targetMessageKey;
    const targetId = target?.id;
    if (typeof targetId !== "string" || !PLAUSIBLE_ID.test(targetId)) return { ok: false, reason: "not-an-edit" };
    const kept = lookup(targetId);
    if (!kept) return { ok: false, reason: "no-secret" };
    const chat = msg.key?.remoteJid;
    // A group's message is edited in that group: a kept key from another
    // chat under the same id is not this message's.
    if (chat && chat.endsWith("@g.us") && kept.chat !== chat) return { ok: false, reason: "no-secret" };
    if (!enc.encPayload?.length || !enc.encIv?.length) return { ok: false, reason: "decrypt-failed" };

    const k = msg.key ?? {};
    const editors = authorSpellings(chat?.endsWith("@g.us") ? [k.participant, k.participantAlt] : [k.remoteJid, k.remoteJidAlt]);
    const authors = kept.senders;
    const plain = tryDecrypt(Buffer.from(enc.encPayload), Buffer.from(enc.encIv), kept.secret, targetId, authors, editors, label);
    if (!plain) return { ok: false, reason: "decrypt-failed" };

    const decoded = proto.Message.decode(plain);
    const inner = normalizeMessageContent(decoded);
    let protocolMessage: proto.Message.IProtocolMessage;
    if (inner?.protocolMessage) {
      // Already an edit notice: accepted only as an edit of the very
      // message the encrypted envelope named.
      const p = inner.protocolMessage;
      if (p.type !== proto.Message.ProtocolMessage.Type.MESSAGE_EDIT || (p.key?.id && p.key.id !== targetId)) {
        return { ok: false, reason: "decrypt-failed" };
      }
      protocolMessage = { ...p, key: { ...target } };
    } else {
      const ts = asNumber(msg.messageTimestamp) * 1000;
      protocolMessage = {
        key: { ...target },
        type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT,
        editedMessage: decoded,
        ...(ts > 0 ? { timestampMs: ts } : {}),
      };
    }
    const message: WAMessage = { ...msg, message: proto.Message.fromObject({ protocolMessage }) } as WAMessage;
    return { ok: true, message };
  } catch {
    return { ok: false, reason: "decrypt-failed" };
  }
}

function tryDecrypt(
  payload: Buffer,
  iv: Buffer,
  secret: Uint8Array,
  targetId: string,
  authors: string[],
  editors: string[],
  label: string,
): Buffer | null {
  // An edit is its author's or nothing. Every group member holds the
  // original's secret, so the editor named in the key derivation must be
  // the editor WhatsApp authenticated (the notice's own key), and that
  // editor must be the original's author.
  //
  // Shared spelling: the same person. Every mix of that person's spellings
  // is tried (a LID original edited under the phone form, or back).
  //
  // No shared spelling, but the two sides CAN be compared (both carry a
  // LID, or both a phone JID) and differ: another person. Refused.
  //
  // No shared spelling and nothing comparable (the original known only by
  // its LID, the edit only by a phone JID, or back): the stored author's
  // spellings are tried as the editor too, as whatsmeow does. The GCM tag
  // decides; the sender cannot be shown to be someone else.
  const kind = (j: string) => j.slice(j.indexOf("@"));
  const shared = editors.some((e) => authors.includes(e));
  if (!shared && editors.some((e) => authors.some((a) => kind(a) === kind(e)))) return null;
  const spellings = shared ? [...new Set([...authors, ...editors])] : [...new Set(authors)];
  const pairs: Array<[string, string]> = [];
  for (const a of spellings) pairs.push([a, a]);
  for (const a of spellings) for (const e of spellings) if (a !== e) pairs.push([a, e]);
  if (!shared) for (const a of authors) for (const e of editors) pairs.push([a, e]);
  const key0 = hmacSign(Buffer.from(secret), new Uint8Array(32), "sha256");
  for (const [author, editor] of pairs) {
    const info = Buffer.concat([Buffer.from(targetId), Buffer.from(author), Buffer.from(editor), Buffer.from(label), new Uint8Array([1])]);
    const decKey = hmacSign(info, key0, "sha256");
    for (const aad of [Buffer.alloc(0), Buffer.from(`${targetId}\u0000${editor}`)]) {
      try {
        return aesDecryptGCM(payload, decKey, iv, aad);
      } catch {
        // The tag did not match: not this spelling.
      }
    }
  }
  return null;
}
