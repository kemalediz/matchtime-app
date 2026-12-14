/**
 * A WhatsApp delete-for-everyone and an edit, read off the protocol
 * message that carries them (2026-11-15, `message-change.ts`).
 *
 * Built with Baileys' own protobuf classes, as `inbound.test.ts` is, so a
 * field-name typo fails here and not on the Pi. Simulated numbers only.
 */
import { describe, it, expect } from "vitest";
import { proto } from "baileys";
import type { WAMessage } from "baileys";
import { isMergedEdit, readMessageChange, readSecretEncrypted } from "./message-change.js";
import { mapInboundMessage, skipReason } from "./inbound.js";

const GROUP = "120363000000000000@g.us";
const TARGET = "3EB0AAAABBBBCCCC0001";
const P = proto.Message.ProtocolMessage.Type;

function wa(message: Record<string, unknown> | null, key: Partial<proto.IMessageKey> = {}): WAMessage {
  return {
    key: { remoteJid: GROUP, fromMe: false, id: "3EB0NOTICE000001", participant: "447700900123@s.whatsapp.net", ...key },
    message: message === null ? null : proto.Message.fromObject(message),
    messageTimestamp: 1763200000,
    pushName: "Sam",
  } as WAMessage;
}

const revoke = (key: Record<string, unknown> = { id: TARGET, remoteJid: GROUP, fromMe: true }) => ({ protocolMessage: { key, type: P.REVOKE } });
const edit = (edited: Record<string, unknown>, id = TARGET) => ({
  protocolMessage: { key: { id, remoteJid: GROUP, fromMe: true }, type: P.MESSAGE_EDIT, editedMessage: edited, timestampMs: 1763200001000 },
});

describe("readMessageChange: a delete for everyone", () => {
  it("names the deleted message by its id, in the chat the notice came in", () => {
    expect(readMessageChange(wa(revoke()))).toEqual({ kind: "revoke", chatJid: GROUP, targetId: TARGET });
  });

  it("an admin deleting someone else's message is the same delete", () => {
    const m = wa(revoke({ id: TARGET, remoteJid: GROUP, fromMe: false, participant: "447700900456@s.whatsapp.net" }), {
      participant: "447700900999@s.whatsapp.net",
    });
    expect(readMessageChange(m)).toEqual({ kind: "revoke", chatJid: GROUP, targetId: TARGET });
  });

  it("inside a disappearing-messages wrapper too", () => {
    expect(readMessageChange(wa({ ephemeralMessage: { message: revoke() } }))).toEqual({ kind: "revoke", chatJid: GROUP, targetId: TARGET });
  });

  it("a revoke that names no message is nothing", () => {
    expect(readMessageChange(wa({ protocolMessage: { type: P.REVOKE } }))).toBeNull();
    expect(readMessageChange(wa(revoke({ id: "bad id with spaces", remoteJid: GROUP })))).toBeNull();
  });
});

describe("readMessageChange: an edit", () => {
  it("a text edited: the edited message's id, its NEW words and when WhatsApp made the edit (round 14: they replace the stored words)", () => {
    const r = readMessageChange(wa(edit({ extendedTextMessage: { text: "  new words " } })));
    expect(r).toEqual({ kind: "edit", chatJid: GROUP, targetId: TARGET, text: "new words", editedAt: 1763200001000 });
  });

  it("inside the editedMessage wrapper, and an edit of a caption (its new caption) or of anything with no words (none)", () => {
    expect(readMessageChange(wa({ editedMessage: { message: edit({ conversation: "wrapped edit" }) } }))).toMatchObject({ kind: "edit", chatJid: GROUP, targetId: TARGET, text: "wrapped edit" });
    expect(readMessageChange(wa(edit({ imageMessage: { mimetype: "image/jpeg", caption: "new caption" } })))).toMatchObject({ kind: "edit", targetId: TARGET, text: "new caption" });
    const sticker = readMessageChange(wa(edit({ stickerMessage: { mimetype: "image/webp" } })));
    expect(sticker).toMatchObject({ kind: "edit", targetId: TARGET });
    expect(sticker?.text).toBeUndefined();
  });

  it("an edit with no time of its own takes the notice's", () => {
    const m = wa({ protocolMessage: { key: { id: TARGET, remoteJid: GROUP, fromMe: true }, type: P.MESSAGE_EDIT, editedMessage: { conversation: "x" } } });
    expect(readMessageChange(m)).toMatchObject({ text: "x", editedAt: 1763200000000 });
  });

  it("an ORIGINAL that Baileys merged its edit into (`editedMessage` holding the new content itself) is a message, not a change; `isMergedEdit` tells it apart", () => {
    const merged = wa({ editedMessage: { message: { conversation: "In" } } });
    expect(readMessageChange(merged)).toBeNull();
    expect(isMergedEdit(merged)).toBe(true);
    expect(isMergedEdit(wa(edit({ conversation: "x" })))).toBe(false);
    expect(isMergedEdit(wa({ conversation: "in" }))).toBe(false);
  });

  it("an edit that names no message is nothing", () => {
    expect(readMessageChange(wa({ protocolMessage: { type: P.MESSAGE_EDIT, editedMessage: { conversation: "x" } } }))).toBeNull();
  });
});

describe("readMessageChange: everything else is not a change", () => {
  it("ordinary messages, other protocol messages, and no content", () => {
    expect(readMessageChange(wa({ conversation: "in" }))).toBeNull();
    expect(readMessageChange(wa({ protocolMessage: { type: P.APP_STATE_SYNC_KEY_SHARE } }))).toBeNull();
    expect(readMessageChange(wa({ protocolMessage: { type: P.EPHEMERAL_SETTING, ephemeralExpiration: 86400 } }))).toBeNull();
    expect(readMessageChange(wa(null))).toBeNull();
    expect(readMessageChange({} as WAMessage)).toBeNull();
  });

  it("the live mapper still hands neither up as a chat message (it is not re-analysed)", () => {
    expect(mapInboundMessage(wa(revoke()))).toBeNull();
    expect(mapInboundMessage(wa(edit({ conversation: "edited" })))).toBeNull();
    expect(skipReason(wa(revoke()))).toMatch(/protocol message/);
  });
});

/**
 * A `secretEncryptedMessage` (14 Dec 2026, T600): WhatsApp sends some edits
 * encrypted with the ORIGINAL message's `messageSecret`. Baileys 7.0.0-rc14
 * has the proto but no decrypt for it, and the bot keeps no player
 * message's secret, so it cannot be read as an edit. It is logged with its
 * type and target so a real one confirms which type arrives in prod.
 */
const S = proto.Message.SecretEncryptedMessage.SecretEncType;
const secret = (secretEncType: number | undefined, target: Record<string, unknown> | null = { id: TARGET, remoteJid: GROUP, fromMe: false, participant: "447700900123@s.whatsapp.net" }) => ({
  secretEncryptedMessage: {
    ...(target ? { targetMessageKey: target } : {}),
    encPayload: Buffer.from("ciphertext-not-words"),
    encIv: Buffer.from("iv-iv-iv-iv-"),
    ...(secretEncType === undefined ? {} : { secretEncType }),
  },
});

describe("readSecretEncrypted: an encrypted edit the bot cannot decrypt", () => {
  it("names its type and the edited message's id", () => {
    expect(readSecretEncrypted(wa(secret(S.MESSAGE_EDIT)))).toEqual({ encType: "MESSAGE_EDIT", targetId: TARGET, targetFromMe: false });
    expect(readSecretEncrypted(wa(secret(S.EVENT_EDIT)))).toEqual({ encType: "EVENT_EDIT", targetId: TARGET, targetFromMe: false });
    expect(readSecretEncrypted(wa(secret(S.MESSAGE_EDIT, { id: TARGET, fromMe: true })))).toMatchObject({ targetFromMe: true });
  });

  it("an unset type, an unknown number and a missing or implausible target never throw", () => {
    expect(readSecretEncrypted(wa(secret(undefined)))).toEqual({ encType: "UNKNOWN", targetId: TARGET, targetFromMe: false });
    expect(readSecretEncrypted(wa(secret(77)))).toMatchObject({ encType: "type 77" });
    expect(readSecretEncrypted(wa(secret(S.MESSAGE_EDIT, null)))).toEqual({ encType: "MESSAGE_EDIT", targetId: null, targetFromMe: null });
    expect(readSecretEncrypted(wa(secret(S.MESSAGE_EDIT, { id: "bad id with spaces" })))).toMatchObject({ targetId: null });
  });

  it("inside a wrapper too, and anything else is not one", () => {
    expect(readSecretEncrypted(wa({ ephemeralMessage: { message: secret(S.MESSAGE_EDIT) } }))).toMatchObject({ encType: "MESSAGE_EDIT", targetId: TARGET });
    expect(readSecretEncrypted(wa({ conversation: "in" }))).toBeNull();
    expect(readSecretEncrypted(wa(edit({ conversation: "x" })))).toBeNull();
    expect(readSecretEncrypted(wa(null))).toBeNull();
    expect(readSecretEncrypted({} as WAMessage)).toBeNull();
  });

  it("is not a change and not a message; the skip reason names its type (a bounded set, so the tally stays small) and never the payload", () => {
    const m = wa(secret(S.MESSAGE_EDIT));
    expect(readMessageChange(m)).toBeNull();
    expect(mapInboundMessage(m)).toBeNull();
    expect(skipReason(m)).toBe("secretEncryptedMessage (secretEncType=MESSAGE_EDIT) is not a type this bot reads");
    expect(skipReason(wa(secret(S.EVENT_EDIT)))).toBe("secretEncryptedMessage (secretEncType=EVENT_EDIT) is not a type this bot reads");
    expect(skipReason(m)).not.toContain(TARGET);
  });
});
