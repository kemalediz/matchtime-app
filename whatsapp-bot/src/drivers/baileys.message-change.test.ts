/**
 * The Baileys driver hands a delete-for-everyone and an edit up on their
 * own event, `onMessageChange`, and NEVER as a chat message (2026-11-15).
 * Round 2: whether the sender is a group admin (read from the group's
 * metadata). An edit is handed up by ids only, never its new words; a
 * merged edit is the message plus an edit. Against a fake socket: no
 * WhatsApp connection, no send. Simulated numbers and made-up people.
 */
import { describe, it, expect } from "vitest";
import { proto, type GroupMetadata, type WAMessage } from "baileys";
import type { InboundMessage, MessageChangeEvent } from "../driver.js";
import { FakeSocket, manualScheduler } from "../baileys/fake-socket.js";
import { createBaileysConnection } from "../baileys/lifecycle.js";
import { createSessionLedger } from "../baileys/session-ledger.js";
import { makeBaileysDriver } from "./baileys.js";

const GROUP = "120363000000000000@g.us";
const PLAYER_PN = "447700900123@s.whatsapp.net";
const PLAYER_LID = "158055467598020@lid";
const ADMIN_LID = "158055467598021@lid";
const ADMIN_PN = "447700900124@s.whatsapp.net";
const TARGET = "3EB0AAAABBBBCCCC0001";
const P = proto.Message.ProtocolMessage.Type;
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
        participants: [
          { id: PLAYER_LID, phoneNumber: PLAYER_PN, admin: null },
          { id: ADMIN_LID, phoneNumber: ADMIN_PN, admin: "admin" },
          { id: "158000000000001@lid", phoneNumber: "447700900001@s.whatsapp.net", admin: "admin" },
        ],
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
  const driver = makeBaileysDriver({ connection: connection as never, log: (l) => logs.push(l), error: (l) => errors.push(l) });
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
  return { driver, changes, messages, logs, errors, upsert, sock: () => sockets[sockets.length - 1] };
}

function wa(message: Record<string, unknown>, key: Partial<proto.IMessageKey> = {}): WAMessage {
  return {
    key: { remoteJid: GROUP, fromMe: false, id: "3EB0NOTICE000001", participant: PLAYER_LID, participantAlt: PLAYER_PN, ...key },
    message: proto.Message.fromObject(message),
    messageTimestamp: Math.floor(Date.now() / 1000),
    pushName: "Sam",
  } as WAMessage;
}

const revoke = { protocolMessage: { key: { id: TARGET, remoteJid: GROUP, fromMe: true }, type: P.REVOKE } };
const editOf = (edited: Record<string, unknown>) => ({
  editedMessage: { message: { protocolMessage: { key: { id: TARGET, remoteJid: GROUP, fromMe: true }, type: P.MESSAGE_EDIT, editedMessage: edited } } },
});
const edit = (text: string) => editOf({ conversation: text });

describe("onMessageChange", () => {
  it("a group delete: handed up with the deleted id, the group and who sent it, never as a message", async () => {
    const t = await started();
    await t.upsert(wa(revoke));
    expect(t.messages).toEqual([]);
    expect(t.changes).toEqual([
      {
        kind: "revoke",
        chatId: GROUP,
        isGroup: true,
        messageId: TARGET,
        senderJids: [PLAYER_LID, "447700900123@c.us"],
        senderPhone: "447700900123",
        byAdmin: false,
        // Whether the sender is an admin is read by the change handler, off this queue (round 8).
        adminUnknown: true,
        fromMe: false,
      },
    ]);
  });

  it("a group delete is handed up at once, with no roster read on the message queue: a slow read never holds up the next club message", async () => {
    const t = await started();
    let release!: () => void;
    t.sock().metadataHold = new Promise<void>((r) => (release = r));
    const calls = t.sock().metadataCalls.length;
    await t.upsert(wa(revoke, { participant: ADMIN_LID, participantAlt: ADMIN_PN }));
    await t.upsert(wa({ conversation: "in" }, { id: "3EB0AFTERDEL0001", remoteJid: "120363000000000333@g.us" }));
    expect(t.changes).toEqual([expect.objectContaining({ kind: "revoke", byAdmin: false, adminUnknown: true, senderJids: [ADMIN_LID, "447700900124@c.us"] })]);
    expect(t.messages).toHaveLength(1);
    expect(t.sock().metadataCalls.length).toBe(calls);
    release();
  });

  it("isGroupAdmin answers the re-check: true, false, or null when it still cannot be read", async () => {
    const t = await started();
    expect(await t.driver.isGroupAdmin!(GROUP, [ADMIN_LID])).toBe(true);
    expect(await t.driver.isGroupAdmin!(GROUP, [PLAYER_LID])).toBe(false);
    t.sock().groupError = new Error("rate-overlimit");
    expect(await t.driver.isGroupAdmin!("120363000000009999@g.us", [ADMIN_LID])).toBeNull();
  });

  it("a group edit: handed up by ids, sender and its NEW words (never as a message); never an admin's; the words never logged", async () => {
    const t = await started();
    const calls = t.sock().metadataCalls.length;
    await t.upsert(wa(editOf({ extendedTextMessage: { text: "my new secret words @447700900456", contextInfo: { mentionedJid: ["447700900456@s.whatsapp.net"] } } }), { participant: ADMIN_LID, participantAlt: ADMIN_PN }));
    expect(t.messages).toEqual([]);
    expect(t.changes).toEqual([
      {
        kind: "edit",
        chatId: GROUP,
        isGroup: true,
        messageId: TARGET,
        senderJids: [ADMIN_LID, "447700900124@c.us"],
        senderPhone: "447700900124",
        byAdmin: false,
        fromMe: false,
        text: "my new secret words @447700900456",
        editedAt: expect.any(Number),
      },
    ]);
    // No admin lookup for an edit: only its author may edit.
    expect(t.sock().metadataCalls.length).toBe(calls);
    expect([...t.logs, ...t.errors].join("\n")).not.toContain("secret");
    expect(t.logs.some((l) => /an edit of 3EB0AAAABBBBCCCC0001/.test(l))).toBe(true);
  });

  it("an original Baileys merged its edit into (after a reconnect) is handed up ONCE as the message it arrived as, AND as an edit by its author (ids only), with or without the notice behind it", async () => {
    const t = await started();
    const original = wa({ editedMessage: { message: { conversation: "In" } } }, { id: TARGET });
    const notice = wa(edit("In"), { id: "3EB0NOTICE000077" });
    t.sock().emit("messages.upsert", { messages: [original, notice], type: "notify" });
    for (let i = 0; i < 10; i++) await tick();
    expect(t.messages).toHaveLength(1);
    expect((t.messages[0] as unknown as { body: string }).body).toBe("In");
    expect(t.changes).toEqual([
      expect.objectContaining({ kind: "edit", messageId: TARGET, senderJids: [PLAYER_LID, "447700900123@c.us"], byAdmin: false, text: "In" }),
      expect.objectContaining({ kind: "edit", messageId: TARGET, senderJids: [PLAYER_LID, "447700900123@c.us"], byAdmin: false, text: "In" }),
    ]);
    const alone = await started();
    await alone.upsert(wa({ editedMessage: { message: { conversation: "Out" } } }, { id: "3EB0MERGED000002" }));
    expect(alone.messages).toHaveLength(1);
    expect(alone.changes).toEqual([expect.objectContaining({ kind: "edit", messageId: "3EB0MERGED000002", isGroup: true, fromMe: false })]);
  });

  it("a delete from MatchTime's own phone (an admin on the bot's number) is handed up under the bot's own spellings, for the handler's admin check", async () => {
    const t = await started();
    await t.upsert(wa(revoke, { fromMe: true, participant: undefined, participantAlt: undefined }));
    expect(t.changes).toHaveLength(1);
    expect(t.changes[0]).toMatchObject({ kind: "revoke", fromMe: true, messageId: TARGET, adminUnknown: true });
    expect(t.changes[0].senderJids).toEqual(expect.arrayContaining(["447700900001@c.us", "158000000000001@lid"]));
    expect(await t.driver.isGroupAdmin!(GROUP, t.changes[0].senderJids)).toBe(true);
  });

  it("our own edits are not handed up: MatchTime's words are not a member's", async () => {
    const t = await started();
    await t.upsert(wa(edit("ours"), { fromMe: true }));
    expect(t.changes).toEqual([]);
    expect(t.messages).toEqual([]);
  });

  it("a DM delete is handed up as a DM, in the phone spelling the bot uses", async () => {
    const t = await started();
    await t.upsert(wa(revoke, { remoteJid: PLAYER_PN, participant: undefined, participantAlt: undefined }));
    expect(t.changes).toEqual([expect.objectContaining({ kind: "revoke", chatId: "447700900123@c.us", isGroup: false, messageId: TARGET, byAdmin: false })]);
  });

  it("an ordinary message is still a message, and not a change", async () => {
    const t = await started();
    await t.upsert(wa({ conversation: "in" }, { id: "3EB0ORDINARY0001" }));
    expect(t.changes).toEqual([]);
    expect(t.messages).toHaveLength(1);
  });

  it("an encrypted edit (secretEncryptedMessage) is skipped, not handed up, and its log line names its type and the edited message's id (T600)", async () => {
    const t = await started();
    await t.upsert(
      wa({
        secretEncryptedMessage: {
          targetMessageKey: { id: TARGET, remoteJid: GROUP, fromMe: false, participant: PLAYER_LID },
          encPayload: Buffer.from("ciphertext"),
          encIv: Buffer.from("iv-iv-iv-iv-"),
          secretEncType: proto.Message.SecretEncryptedMessage.SecretEncType.MESSAGE_EDIT,
        },
      }),
    );
    expect(t.changes).toEqual([]);
    expect(t.messages).toEqual([]);
    const line = t.logs.find((l) => l.includes("skipped: secretEncryptedMessage"));
    expect(line).toContain("skipped: secretEncryptedMessage (secretEncType=MESSAGE_EDIT) is not a type this bot reads");
    expect(line).toContain(`target=${TARGET} targetFromMe=false`);
  });
});
