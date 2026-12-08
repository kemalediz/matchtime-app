/**
 * An admin-group notice that ASKS the organisers something a YES answers
 * (review of 2c0fab5a, 1): it is logged as MatchTime's question only when
 * the post is really going out (the due-posts claim, as the scheduled HQ
 * questions are, `recordScheduledHqQuestion`), never when it is queued. A
 * notice held through quiet hours or a mute asks nothing yet, so an
 * unrelated YES meanwhile cannot answer it.
 *
 * The ask ref rides on the job (`BotJob.aboutKey`, "hq-ask:<ref>") and comes
 * out as the instruction's server-side `hqAskRef` only when it goes to the
 * group; a fallback to the owner by DM carries none.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const dbMock = vi.hoisted(() => ({
  organisation: { findUnique: vi.fn() },
  membership: { findMany: vi.fn() },
  botJob: { create: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ db: dbMock }));
vi.mock("@/lib/group-postability-store", () => ({ isGroupPostable: vi.fn(async () => true) }));

import { adminGroupJobInstruction, loadAdminChannel, sendAdminNotice } from "../admin-channel";

const ORG = "org-fnf";
const GROUP = "120363900000000001@g.us";
const OWNER = { id: "u-owner", name: "Hamzah", phoneNumber: "+447700900101" };
const NOON = new Date("2026-09-30T11:00:00Z");
const NIGHT = new Date("2026-09-30T23:30:00Z");
const text = () => "Shall I send them an invite? Say *@Match Time YES* here";

function org(over: Record<string, unknown> = {}) {
  dbMock.organisation.findUnique.mockResolvedValue({ id: ORG, name: "FNF", language: "en", adminChannelMode: "admin-group", adminChannelUserId: null, adminGroupId: GROUP, ...over });
}

beforeEach(() => {
  vi.clearAllMocks();
  dbMock.membership.findMany.mockResolvedValue([{ role: "OWNER", user: OWNER }]);
  dbMock.botJob.create.mockImplementation(async ({ data }) => ({ id: "j1", ...data }));
});

describe("hqAskRef: logged when claimed, not when queued", () => {
  it("the admin-group job carries the ask ref; posted in the group the instruction has it", async () => {
    org();
    await sendAdminNotice({ orgId: ORG, now: NOON, text, hqAskRef: "join-request:inv1" });
    const data = dbMock.botJob.create.mock.calls[0][0].data;
    expect(data).toMatchObject({ kind: "admin-group", aboutKey: "hq-ask:join-request:inv1" });
    const ch = (await loadAdminChannel(ORG))!;
    expect(adminGroupJobInstruction({ id: "j1", text: data.text, aboutKey: data.aboutKey }, ch, { adminGroup: true }, NOON)).toMatchObject({
      kind: "admin-group-message",
      key: "botjob-j1",
      hqAskRef: "join-request:inv1",
    });
  });

  it("queued at night it is held (sendAfter), and at night it is not emitted at all", async () => {
    org();
    await sendAdminNotice({ orgId: ORG, now: NIGHT, text, hqAskRef: "join-request:inv1" });
    const data = dbMock.botJob.create.mock.calls[0][0].data;
    expect(data.sendAfter).toBeInstanceOf(Date);
    const ch = (await loadAdminChannel(ORG))!;
    expect(adminGroupJobInstruction({ id: "j1", text: data.text, aboutKey: data.aboutKey }, ch, { adminGroup: true }, NIGHT)).toBeNull();
  });

  it("falling back to the owner by DM it carries no ask ref", async () => {
    org();
    await sendAdminNotice({ orgId: ORG, now: NOON, text, hqAskRef: "join-request:inv1" });
    const data = dbMock.botJob.create.mock.calls[0][0].data;
    const ch = (await loadAdminChannel(ORG))!;
    const out = adminGroupJobInstruction({ id: "j1", text: data.text, aboutKey: data.aboutKey }, ch, { adminGroup: false }, NOON);
    expect(out).toMatchObject({ kind: "dm" });
    expect(out).not.toHaveProperty("hqAskRef");
  });

  it("a job without the ref, or with another aboutKey, emits none", async () => {
    org();
    const ch = (await loadAdminChannel(ORG))!;
    expect(adminGroupJobInstruction({ id: "j1", text: "x" }, ch, { adminGroup: true }, NOON)).not.toHaveProperty("hqAskRef");
    expect(adminGroupJobInstruction({ id: "j1", text: "x", aboutKey: "m1:fee-confirm" }, ch, { adminGroup: true }, NOON)).not.toHaveProperty("hqAskRef");
  });

  it("by DM (no admin group) the ask ref is not written on the DM copies", async () => {
    org({ adminChannelMode: "each-admin", adminGroupId: null });
    await sendAdminNotice({ orgId: ORG, now: NOON, text, hqAskRef: "join-request:inv1" });
    expect(dbMock.botJob.create.mock.calls[0][0].data).not.toHaveProperty("aboutKey");
  });
});
