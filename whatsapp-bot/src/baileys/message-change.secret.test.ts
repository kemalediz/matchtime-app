/**
 * An edit sent encrypted (`secretEncryptedMessage`), read with the
 * original message's kept key (T606, `message-change.ts`).
 *
 * The test encrypts the way WhatsApp does, with Baileys' own primitives:
 * HKDF-SHA256 (no salt, info = original id + original author + editor +
 * "Message Edit") over the original's `messageSecret`, then AES-256-GCM
 * with the tag appended (`aesEncryptGCM`). The decrypt under test derives
 * its key the way Baileys' `decryptPollVote` does (HMAC extract and one
 * expand block), so this round trip also proves the two derivations agree.
 * Simulated numbers only.
 */
import { describe, it, expect } from "vitest";
import { aesEncryptGCM, hkdf, proto } from "baileys";
import type { WAMessage } from "baileys";
import { decryptSecretEdit, readMessageChange, readMessageSecret } from "./message-change.js";
import type { StoredMessageSecret } from "./message-secrets.js";

const GROUP = "120363000000000000@g.us";
const LID = "158055467598020@lid";
const PN = "447700900123@s.whatsapp.net";
const OTHER_PN = "447700900999@s.whatsapp.net";
const TARGET = "3EB0AAAABBBBCCCC0001";
const SECRET = new Uint8Array(32).map((_, i) => (i * 7 + 3) & 0xff);
const T = proto.Message.SecretEncryptedMessage.SecretEncType;

function encrypt(content: Record<string, unknown>, o: { secret?: Uint8Array; author?: string; editor?: string; label?: string; aad?: Buffer } = {}) {
  const info = `${TARGET}${o.author ?? PN}${o.editor ?? PN}${o.label ?? "Message Edit"}`;
  const key = hkdf(Buffer.from(o.secret ?? SECRET), 32, { info });
  const iv = Buffer.alloc(12, 5);
  const plain = proto.Message.encode(proto.Message.fromObject(content)).finish();
  return { encPayload: aesEncryptGCM(Buffer.from(plain), Buffer.from(key), iv, o.aad ?? Buffer.alloc(0)), encIv: iv };
}

function editMsg(enc: { encPayload: Buffer; encIv: Buffer }, type = T.MESSAGE_EDIT, key: Partial<proto.IMessageKey> = {}): WAMessage {
  return {
    key: { remoteJid: GROUP, fromMe: false, id: "3EB0EDITNOTICE01", participant: LID, participantAlt: PN, ...key },
    message: proto.Message.fromObject({
      secretEncryptedMessage: {
        targetMessageKey: { remoteJid: GROUP, id: TARGET, fromMe: false, participant: LID },
        encPayload: enc.encPayload,
        encIv: enc.encIv,
        secretEncType: type,
      },
    }),
    messageTimestamp: 1765700000,
    pushName: "Sam",
  } as WAMessage;
}

const stored: StoredMessageSecret = { id: TARGET, chat: GROUP, senders: [LID, PN], secret: SECRET, storedAt: 0 };
const lookup = (id: string | null | undefined) => (id === TARGET ? stored : undefined);

describe("decryptSecretEdit", () => {
  it("decrypts an encrypted edit with the original's key and hands back an ordinary edit, read by readMessageChange", () => {
    const r = decryptSecretEdit(editMsg(encrypt({ conversation: "  out tonight sorry " })), lookup);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(readMessageChange(r.message)).toEqual({ kind: "edit", chatJid: GROUP, targetId: TARGET, text: "out tonight sorry", editedAt: 1765700000000 });
    // The notice's own key is kept: who sent it, and whether it was ours.
    expect(r.message.key).toEqual(expect.objectContaining({ id: "3EB0EDITNOTICE01", participant: LID, fromMe: false }));
  });

  it("whichever spelling of the author WhatsApp used (LID or phone)", () => {
    for (const author of [LID, PN]) {
      const r = decryptSecretEdit(editMsg(encrypt({ extendedTextMessage: { text: "in" } }, { author, editor: author })), lookup);
      expect(r.ok && readMessageChange(r.message)?.text).toBe("in");
    }
  });

  it("a decrypted content that is itself an edit notice is read as that edit, of the target the notice named", () => {
    const inner = { protocolMessage: { key: { id: TARGET, remoteJid: GROUP }, type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT, editedMessage: { conversation: "bench" }, timestampMs: 1765700005000 } };
    const r = decryptSecretEdit(editMsg(encrypt(inner)), lookup);
    expect(r.ok && readMessageChange(r.message)).toEqual({ kind: "edit", chatJid: GROUP, targetId: TARGET, text: "bench", editedAt: 1765700005000 });
  });

  it("a decrypted notice naming ANOTHER message, or a delete, is refused", () => {
    const other = { protocolMessage: { key: { id: "3EB0SOMETHINGELSE1" }, type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT, editedMessage: { conversation: "x" } } };
    expect(decryptSecretEdit(editMsg(encrypt(other)), lookup)).toEqual({ ok: false, reason: "decrypt-failed" });
    const revoke = { protocolMessage: { key: { id: TARGET }, type: proto.Message.ProtocolMessage.Type.REVOKE } };
    expect(decryptSecretEdit(editMsg(encrypt(revoke)), lookup)).toEqual({ ok: false, reason: "decrypt-failed" });
  });

  it("original known only by its phone JID, the edit only by its LID: the stored author is tried as the editor too (the tag decides)", () => {
    const pnOnly: StoredMessageSecret = { ...stored, senders: [PN] };
    const enc = encrypt({ conversation: "in after all" }, { author: PN, editor: PN });
    const r = decryptSecretEdit(editMsg(enc, T.MESSAGE_EDIT, { participant: LID, participantAlt: undefined }), (id) => (id === TARGET ? pnOnly : undefined));
    expect(r.ok && readMessageChange(r.message)?.text).toBe("in after all");
  });

  it("no shared spelling but comparable (both phone JIDs, different): another person, refused before any try", () => {
    const pnOnly: StoredMessageSecret = { ...stored, senders: [PN] };
    const enc = encrypt({ conversation: "x" }, { author: PN, editor: PN });
    const r = decryptSecretEdit(editMsg(enc, T.MESSAGE_EDIT, { participant: OTHER_PN, participantAlt: undefined }), (id) => (id === TARGET ? pnOnly : undefined));
    expect(r).toEqual({ ok: false, reason: "decrypt-failed" });
  });

  it("an event edit uses its own label", () => {
    const r = decryptSecretEdit(editMsg(encrypt({ conversation: "moved" }, { label: "Event Edit" }), T.EVENT_EDIT), lookup);
    expect(r.ok).toBe(true);
  });

  it("no kept key: no-secret", () => {
    expect(decryptSecretEdit(editMsg(encrypt({ conversation: "x" })), () => undefined)).toEqual({ ok: false, reason: "no-secret" });
  });

  it("a wrong key, a tampered payload, or an edit by someone else: decrypt-failed", () => {
    expect(decryptSecretEdit(editMsg(encrypt({ conversation: "x" }, { secret: new Uint8Array(32).fill(1) })), lookup)).toEqual({ ok: false, reason: "decrypt-failed" });
    const enc = encrypt({ conversation: "x" });
    enc.encPayload[0] ^= 1;
    expect(decryptSecretEdit(editMsg(enc), lookup)).toEqual({ ok: false, reason: "decrypt-failed" });
    const forged = editMsg(encrypt({ conversation: "x" }, { editor: OTHER_PN }), T.MESSAGE_EDIT, { participant: "158000000000999@lid", participantAlt: OTHER_PN });
    expect(decryptSecretEdit(forged, lookup)).toEqual({ ok: false, reason: "decrypt-failed" });
    // Every member holds the original's secret: another member encrypting
    // AS the author is still refused, because the notice's own sender is not him.
    const posing = editMsg(encrypt({ conversation: "x" }), T.MESSAGE_EDIT, { participant: "158000000000999@lid", participantAlt: OTHER_PN });
    expect(decryptSecretEdit(posing, lookup)).toEqual({ ok: false, reason: "decrypt-failed" });
  });

  it("not an edit (UNKNOWN type, or no secretEncryptedMessage at all) is left alone", () => {
    expect(decryptSecretEdit(editMsg(encrypt({ conversation: "x" }), T.UNKNOWN), lookup)).toEqual({ ok: false, reason: "not-an-edit" });
    const plain = { key: { remoteJid: GROUP, id: "X000000000000001" }, message: { conversation: "hi" } } as WAMessage;
    expect(decryptSecretEdit(plain, lookup)).toEqual({ ok: false, reason: "not-an-edit" });
  });

  it("the result never carries the key", () => {
    const r = decryptSecretEdit(editMsg(encrypt({ conversation: "in" })), lookup);
    expect(JSON.stringify(r)).not.toContain(Buffer.from(SECRET).toString("base64"));
  });
});

describe("readMessageSecret", () => {
  const original = (key: Partial<proto.IMessageKey>, message: Record<string, unknown>) =>
    ({ key: { remoteJid: GROUP, id: TARGET, fromMe: false, participant: `${LID.split("@")[0]}:3@lid`, participantAlt: PN, ...key }, message: proto.Message.fromObject(message) }) as WAMessage;

  it("a member's group message with a secret: its id, chat, author spellings (device-free) and the secret", () => {
    const r = readMessageSecret(original({}, { conversation: "in", messageContextInfo: { messageSecret: SECRET } }));
    expect(r?.id).toBe(TARGET);
    expect(r?.chat).toBe(GROUP);
    expect(r?.senders).toEqual([LID, PN]);
    expect(Buffer.from(r!.secret).equals(Buffer.from(SECRET))).toBe(true);
  });

  it("a DM: the chat is the author", () => {
    const r = readMessageSecret(original({ remoteJid: LID, participant: undefined, participantAlt: undefined, remoteJidAlt: PN }, { conversation: "hi", messageContextInfo: { messageSecret: SECRET } }));
    expect(r?.senders).toEqual([LID, PN]);
  });

  it("inside a wrapper too (device-sent, ephemeral)", () => {
    const r = readMessageSecret(original({}, { ephemeralMessage: { message: { conversation: "in", messageContextInfo: { messageSecret: SECRET } } } }));
    expect(r?.id).toBe(TARGET);
  });

  it("only messages whose edit has words: a text, or media with a caption", () => {
    const withSecret = (m: Record<string, unknown>) => ({ ...m, messageContextInfo: { messageSecret: SECRET } });
    expect(readMessageSecret(original({}, withSecret({ extendedTextMessage: { text: "in" } })))).not.toBeNull();
    expect(readMessageSecret(original({}, withSecret({ imageMessage: { caption: "teams" } })))).not.toBeNull();
    expect(readMessageSecret(original({}, withSecret({ imageMessage: {} })))).toBeNull();
    expect(readMessageSecret(original({}, withSecret({ stickerMessage: {} })))).toBeNull();
    expect(readMessageSecret(original({}, withSecret({ audioMessage: { ptt: true } })))).toBeNull();
    expect(readMessageSecret(original({}, withSecret({ reactionMessage: { text: "+1" } })))).toBeNull();
    expect(readMessageSecret(original({}, withSecret({ eventMessage: { name: "Friday 7pm" } })))).toBeNull();
  });

  it("nothing for our own message, one with no secret, or an edit or encrypted edit itself", () => {
    expect(readMessageSecret(original({ fromMe: true }, { conversation: "in", messageContextInfo: { messageSecret: SECRET } }))).toBeNull();
    expect(readMessageSecret(original({}, { conversation: "in" }))).toBeNull();
    expect(readMessageSecret(original({}, { protocolMessage: { type: 14 }, messageContextInfo: { messageSecret: SECRET } }))).toBeNull();
    expect(readMessageSecret(original({}, { secretEncryptedMessage: { secretEncType: 2 }, messageContextInfo: { messageSecret: SECRET } }))).toBeNull();
  });
});
