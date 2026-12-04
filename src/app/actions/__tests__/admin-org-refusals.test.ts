/**
 * THE ORGANISATION ACTIONS' REFUSALS ARE RETURNED, NOT THROWN (2026-12-04).
 *
 * In a production build Next replaces a thrown server action's message
 * with "An error occurred in the Server Components render". The settings
 * page (team names), /admin/organisations (delete) and /create-org each
 * toasted `err.message`, so the admin saw that line instead of the reason.
 * A refusal the admin can meet now comes back as `{ ok: false, error }`
 * with nothing written; not signed in and anything unexpected still throw.
 * The lifecycle pair (dormant, reactivate) is pinned in org-dormancy.test.ts.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { en } from "@/lib/i18n/strings.en";
import { tr } from "@/lib/i18n/strings.tr";

const authMock = vi.fn();
const orgFindUnique = vi.fn();
const orgUpdate = vi.fn();
const orgCreate = vi.fn();
const membershipFindUnique = vi.fn();
const isSuperadminMock = vi.fn();
const wipeOrg = vi.fn();
const selfJoin = vi.fn();

vi.mock("@/lib/auth", () => ({ auth: () => authMock() }));
vi.mock("@/lib/db", () => ({
  db: {
    organisation: {
      findUnique: (...a: unknown[]) => orgFindUnique(...a),
      update: (...a: unknown[]) => orgUpdate(...a),
      create: (...a: unknown[]) => orgCreate(...a),
    },
    membership: { findUnique: (...a: unknown[]) => membershipFindUnique(...a) },
  },
}));
vi.mock("@/lib/org", () => ({
  isSuperadmin: (...a: unknown[]) => isSuperadminMock(...a),
  getCurrentOrgId: vi.fn(async () => null),
  setCurrentOrgId: vi.fn(),
  requireOrgAdmin: vi.fn(),
}));
vi.mock("@/lib/wipe-org", () => ({ wipeOrg: (...a: unknown[]) => wipeOrg(...a) }));
vi.mock("@/lib/self-join-flag", () => ({ selfJoinEnabledForRequest: () => selfJoin() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { createOrganisation, deleteOrganisation, setOrgTeamLabels } from "../org";

beforeEach(() => {
  vi.clearAllMocks();
  authMock.mockResolvedValue({ user: { id: "u1" } });
  orgFindUnique.mockResolvedValue({ id: "org1", name: "Riverside FC", slug: "riverside-fc", language: "en" });
  orgUpdate.mockResolvedValue({});
  orgCreate.mockImplementation(async ({ data }: { data: { slug: string } }) => ({ id: "org-new", slug: data.slug }));
  isSuperadminMock.mockResolvedValue(false);
  membershipFindUnique.mockResolvedValue({ role: "OWNER", leftAt: null });
  wipeOrg.mockResolvedValue(undefined);
  selfJoin.mockResolvedValue(false);
});

describe("setOrgTeamLabels", () => {
  it("saves two different names", async () => {
    await expect(setOrgTeamLabels("org1", "Lions", "Tigers")).resolves.toEqual({ teamLabels: ["Lions", "Tigers"] });
    expect(orgUpdate).toHaveBeenCalledTimes(1);
  });

  it("returns 'must be different' in the club's language and writes nothing", async () => {
    await expect(setOrgTeamLabels("org1", "Lions", "lions")).resolves.toEqual({ ok: false, error: en.st_team_names_same });
    orgFindUnique.mockResolvedValue({ language: "tr" });
    await expect(setOrgTeamLabels("org1", "Aslan", "ASLAN")).resolves.toEqual({ ok: false, error: tr.st_team_names_same });
    expect(orgUpdate).not.toHaveBeenCalled();
  });

  it("still throws when nobody is signed in", async () => {
    authMock.mockResolvedValue(null);
    await expect(setOrgTeamLabels("org1", "Lions", "Tigers")).rejects.toThrow(/authenticated/i);
  });
});

describe("deleteOrganisation", () => {
  it("wipes the club for its OWNER who types the slug back", async () => {
    await expect(deleteOrganisation("org1", "riverside-fc")).resolves.toEqual({ ok: true });
    expect(wipeOrg).toHaveBeenCalledWith("org1");
  });

  it("returns a mistyped slug as a refusal and wipes nothing", async () => {
    const r = await deleteOrganisation("org1", "riverside");
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/slug/i) });
    expect(wipeOrg).not.toHaveBeenCalled();
  });

  it("returns 'only the owner' to a plain ADMIN and wipes nothing", async () => {
    membershipFindUnique.mockResolvedValue({ role: "ADMIN", leftAt: null });
    const r = await deleteOrganisation("org1", "riverside-fc");
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/owner/i) });
    expect(wipeOrg).not.toHaveBeenCalled();
  });

  it("returns 'not found' for a club that is already gone", async () => {
    orgFindUnique.mockResolvedValue(null);
    const r = await deleteOrganisation("org1", "riverside-fc");
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/not found/i) });
    expect(wipeOrg).not.toHaveBeenCalled();
  });

  it("still throws when nobody is signed in", async () => {
    authMock.mockResolvedValue(null);
    await expect(deleteOrganisation("org1", "riverside-fc")).rejects.toThrow(/authenticated/i);
    expect(wipeOrg).not.toHaveBeenCalled();
  });
});

describe("createOrganisation (/create-org, self-join off)", () => {
  it("creates the club", async () => {
    orgFindUnique.mockResolvedValue(null);
    await expect(createOrganisation({ name: "Riverside FC", slug: "riverside-fc" })).resolves.toEqual({
      orgId: "org-new",
      slug: "riverside-fc",
    });
  });

  it("returns a taken URL as a refusal and creates nothing", async () => {
    const r = await createOrganisation({ name: "Riverside FC", slug: "riverside-fc" });
    expect(r).toEqual({ ok: false, error: "This URL is already taken. Try a different one." });
    expect(orgCreate).not.toHaveBeenCalled();
  });

  it("returns a too-short name as a refusal with the form's own sentence", async () => {
    orgFindUnique.mockResolvedValue(null);
    const r = await createOrganisation({ name: "R", slug: "r-fc" });
    expect(r).toEqual({ ok: false, error: "Organisation name must be at least 2 characters" });
    expect(orgCreate).not.toHaveBeenCalled();
  });

  it("returns 'use the setup form' when self-join is on", async () => {
    selfJoin.mockResolvedValue(true);
    const r = await createOrganisation({ name: "Riverside FC", slug: "riverside-fc" });
    expect(r).toEqual({ ok: false, error: "Please use the club setup form." });
    expect(orgCreate).not.toHaveBeenCalled();
  });
});
