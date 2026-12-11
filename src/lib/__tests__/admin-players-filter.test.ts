/**
 * /admin/players?player=<userId> (T589, Kemal, 11 Dec 2026): the link in
 * the organisers' "new player joined" notice opens the Players page with
 * only that player's row, so the name can be typed straight in. The
 * filter is by user id (never a phone), and an id that is not one of the
 * rows the club's own list returned shows the whole list: another club's
 * player can never be shown through it.
 */
import { describe, expect, it } from "vitest";
import { adminPlayerPath, filterPlayersTo, playerFilterId } from "@/lib/admin-players-filter";

const rows = [{ id: "u1", name: "Ali" }, { id: "u2", name: null }, { id: "u3", name: "Mo" }];

describe("adminPlayerPath", () => {
  it("the Players page filtered to one user id, escaped", () => {
    expect(adminPlayerPath("u2")).toBe("/admin/players?player=u2");
    expect(adminPlayerPath("a b&c")).toBe("/admin/players?player=a%20b%26c");
  });
});

describe("playerFilterId", () => {
  it("reads the one id from the query", () => {
    expect(playerFilterId("u2")).toBe("u2");
    expect(playerFilterId(" u2 ")).toBe("u2");
  });
  it("nothing for no value, an empty value or a repeated parameter", () => {
    expect(playerFilterId(undefined)).toBeNull();
    expect(playerFilterId("")).toBeNull();
    expect(playerFilterId(["u1", "u2"])).toBeNull();
  });
});

describe("filterPlayersTo", () => {
  it("only that player's row when he is in the club's list", () => {
    expect(filterPlayersTo(rows, "u2")).toEqual({ rows: [{ id: "u2", name: null }], filtered: true });
  });
  it("the whole list with no filter", () => {
    expect(filterPlayersTo(rows, null)).toEqual({ rows, filtered: false });
  });
  it("the whole list for an id that is not in this club's list (unknown, or another club's player)", () => {
    expect(filterPlayersTo(rows, "someone-else")).toEqual({ rows, filtered: false });
  });
});
