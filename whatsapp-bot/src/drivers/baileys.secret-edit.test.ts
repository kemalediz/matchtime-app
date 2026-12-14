/**
 * An edit sent encrypted (`secretEncryptedMessage`) reaches the SAME
 * change path as a plain edit (T606): the original's key is kept as it
 * arrives, the edit is decrypted with it and handed up on onMessageChange.
 * Without a key, or when it does not decrypt, the skip line stays, with a
 * reason and ids only. No log line ever carries the key or the new words.
 * Against a fake socket: no WhatsApp connection, no send. Simulated numbers.
 */
import { describe, it, expect } from "vitest";
import { aesEncryptGCM, hkdf, proto, type GroupMetadata, type WAMessage } from "baileys";
import type { InboundMessage, MessageChangeEvent } from "../driver.js";
import { FakeSocket, manualScheduler } from "../baileys/fake-socket.js";
import { createBaileysConnection } from "../baileys/lifecycle.js";
import { createSessionLedger } from "../baileys/session-ledger.js";
import { createMessageSecretStore } from "../baileys/message-secrets.js";
import { makeBaileysDriver } from "./baileys.js";

const GROUP = "120363000000000000@g.us";
const PLAYER_PN = "447700900123@s.whatsapp.net";
const PLAYER_LID = "158055467598020@lid";
const TARGET = "3EB0AAAABBBBCCCC0001";
const SECRET = new Uint8Array(32).map((_, i) => (i * 11 + 1) & 0xff);
const SECRET_B64 = Buffer.from(SECRET).toString("base64");
const NEW_WORDS = "actually out tonight";
const tick = () => new Promise((r) => setImmediate(r));

async function started() {
  const sockets: FakeSocket[] = [];
  const logs: string[] = [];
  const errors: string[] = [];
  const connection = createBaileysConnection<FakeSocket>({
    makeSocket: () => {
      const s = new FakeSocket();
      s.groups[GROUP] = {
        id: GROUP,
        subject: "Sim FC",
        addressingMode: "lid",
        participants: [{ id: PLAYER_LID, phoneNumber: PLAYER_PN, admin: null }],
      } as unknown as GroupMetadata;
      sockets.push(s);
      return s;
    },
    pairPhone: "",
    ledger: createSessionLedger({ load: () => null, save: () => {} }),
    printQr: () => {},
    schedule: manualScheduler().schedule,
    exit: () => {},
    log: (l) => logs.push(l),
    error: (l) => errors.push(l),
  });
  const messageSecrets = createMessageSecretStore({ io: { load: () => null, save: () => {} }, schedule: () => ({ cancel: () => {} }) });
  const driver = makeBaileysDriver({ connection: connection as never, messageSecrets, log: (l) => logs.push(l), error: (l) => errors.push(l) });
  await driver.start();
  sockets[sockets.length - 1].open();
  const changes: MessageChangeEvent[] = [];
  const messages: InboundMessage[] = [];
  driver.onMessageChange!((c) => {
    changes.push(c);
  });
  driver.onMessage((m) => {
    messages.push(m);
  });
  const upsert = async (m: WAMessage) => {
    sockets[sockets.length - 1].emit("messages.upsert", { messages: [m], type: "notify" });
    for (let i = 0; i < 6; i++) await tick();
  };
  return { changes, messages, logs, errors, upsert, messageSecrets };
}

function wa(message: Record<string, unknown>, key: Partial<proto.IMessageKey> = {}): WAMessage {
  return {
    key: { remoteJid: GROUP, fromMe: false, id: TARGET, participant: PLAYER_LID, participantAlt: PLAYER_PN, ...key },
    message: proto.Message.fromObject(message),
    messageTimestamp: Math.floor(Date.now() / 1000),
    pushName: "Sam",
  } as WAMessage;
}

const original = (key: Partial<proto.IMessageKey> = {}) => wa({ conversation: "in", messageContextInfo: { messageSecret: SECRET } }, key);

function encryptedEdit(o: { secret?: Uint8Array; tamper?: boolean; content?: Record<string, unknown>; type?: number } = {}): WAMessage {
  const label = o.type === proto.Message.SecretEncryptedMessage.SecretEncType.EVENT_EDIT ? "Event Edit" : "Message Edit";
  const key = hkdf(Buffer.from(o.secret ?? SECRET), 32, { info: `${TARGET}${PLAYER_LID}${PLAYER_LID}${label}` });
  const iv = Buffer.alloc(12, 9);
  const plain = proto.Message.encode(proto.Message.fromObject(o.content ?? { conversation: NEW_WORDS })).finish();
  const encPayload = aesEncryptGCM(Buffer.from(plain), Buffer.from(key), iv, Buffer.alloc(0));
  if (o.tamper) encPayload[1] ^= 1;
  return wa(
    {
      secretEncryptedMessage: {
        targetMessageKey: { remoteJid: GROUP, id: TARGET, fromMe: false, participant: PLAYER_LID },
        encPayload,
        encIv: iv,
        secretEncType: o.type ?? proto.Message.SecretEncryptedMessage.SecretEncType.MESSAGE_EDIT,
      },
    },
    { id: "3EB0EDITNOTICE01" },
  );
}

function expectNoSecretsInLogs(t: { logs: string[]; errors: string[] }) {
  const all = [...t.logs, ...t.errors].join("\n");
  expect(all).not.toContain(SECRET_B64);
  expect(all).not.toContain(Buffer.from(SECRET).toString("hex"));
  expect(all).not.toContain(NEW_WORDS);
}

describe("an encrypted edit", () => {
  it("the original's key is kept as it arrives; the edit is decrypted and handed up as a plain edit is, never as a message", async () => {
    const t = await started();
    await t.upsert(original());
    expect(t.messages).toHaveLength(1);
    expect(t.messageSecrets.get(TARGET)?.senders).toEqual([PLAYER_LID, PLAYER_PN]);
    await t.upsert(encryptedEdit());
    expect(t.messages).toHaveLength(1);
    expect(t.changes).toEqual([
      expect.objectContaining({ kind: "edit", chatId: GROUP, isGroup: true, messageId: TARGET, text: NEW_WORDS, fromMe: false, senderPhone: "447700900123" }),
    ]);
    expect(t.logs.some((l) => l.includes(`an edit (decrypted) of ${TARGET}`) && l.includes("handed up as a change"))).toBe(true);
    expectNoSecretsInLogs(t);
  });

  it("no kept key (sent before deploy, or older than 7 days): skipped as today, reason no-secret, ids only", async () => {
    const t = await started();
    await t.upsert(encryptedEdit());
    expect(t.changes).toEqual([]);
    expect(t.messages).toEqual([]);
    const line = t.logs.find((l) => l.includes("secretEncryptedMessage"));
    expect(line).toContain(`target=${TARGET}`);
    expect(line).toContain("targetFromMe=false");
    expect(line).toContain("reason=no-secret");
    expectNoSecretsInLogs(t);
  });

  it("a payload that does not decrypt: skipped, reason decrypt-failed", async () => {
    const t = await started();
    await t.upsert(original());
    await t.upsert(encryptedEdit({ tamper: true }));
    expect(t.changes).toEqual([]);
    expect(t.logs.find((l) => l.includes("secretEncryptedMessage"))).toContain("reason=decrypt-failed");
    expectNoSecretsInLogs(t);
  });

  it("our own messages' keys are not kept", async () => {
    const t = await started();
    await t.upsert(original({ fromMe: true, id: "3EB0OURS00000001" }));
    expect(t.messageSecrets.size()).toBe(0);
  });

  it("an event edit (no words, only an event's name) is never handed up: a stored body is never blanked", async () => {
    const t = await started();
    await t.upsert(original());
    await t.upsert(encryptedEdit({ content: { eventMessage: { name: "Friday 7pm", description: "Astro" } }, type: proto.Message.SecretEncryptedMessage.SecretEncType.EVENT_EDIT }));
    expect(t.changes).toEqual([]);
    expect(t.logs.some((l) => l.includes(`an edit (decrypted) of ${TARGET}`) && l.includes("no words, not handed up"))).toBe(true);
    expect(t.logs.join("\n")).not.toContain("Friday 7pm");
  });

  it("a plain edit with no words is not handed up either", async () => {
    const t = await started();
    await t.upsert(
      wa(
        { protocolMessage: { key: { id: TARGET, remoteJid: GROUP, fromMe: false }, type: proto.Message.ProtocolMessage.Type.MESSAGE_EDIT, editedMessage: { imageMessage: {} } } },
        { id: "3EB0EDITNOTICE02" },
      ),
    );
    expect(t.changes).toEqual([]);
    expect(t.logs.some((l) => l.includes(`an edit of ${TARGET}`) && l.includes("no words, not handed up"))).toBe(true);
  });

  it("a voice note's key is not kept: it cannot be edited into words", async () => {
    const t = await started();
    await t.upsert(wa({ audioMessage: { ptt: true }, messageContextInfo: { messageSecret: SECRET } }, { id: "3EB0VOICE0000001" }));
    expect(t.messageSecrets.size()).toBe(0);
  });

  it("a merged edit whose new content has no words (a caption removed) is handed up as the message, but not as an edit", async () => {
    const t = await started();
    await t.upsert(wa({ editedMessage: { message: { imageMessage: { mimetype: "image/jpeg" } } } }, { id: "3EB0MERGED000001" }));
    expect(t.messages).toHaveLength(1);
    expect(t.changes).toEqual([]);
  });
});
