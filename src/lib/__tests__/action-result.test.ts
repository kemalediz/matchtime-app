/**
 * A SERVER ACTION'S REFUSAL IS RETURNED, NOT THROWN (2026-12-04).
 *
 * Next.js replaces the message of an error thrown by a server action with
 * a generic "An error occurred in the Server Components render" in a
 * production build. The pay page showed `err.message` in a toast, so a
 * player whose organiser had not finished connecting their bank saw that
 * generic line instead of the reason. A refusal meant for the person is
 * now RETURNED as `{ ok: false, error }`, and the page shows it.
 *
 * Pinned here:
 *   - `refusal` / `isRefusal`: the shape and its guard
 *   - `refusalsReturned`: a `UserFacingError` thrown by shared lib code
 *     becomes a refusal; anything else is still thrown
 *   - `callAction`: what the page shows. A refusal's own sentence; for a
 *     thrown error, the page's fallback (never `err.message`, which is
 *     the generic Next line in production).
 */
import { describe, expect, it } from "vitest";
import {
  callAction,
  isRefusal,
  refusal,
  refusalsReturned,
  UserFacingError,
} from "@/lib/action-result";

describe("refusal", () => {
  it("is { ok: false, error }", () => {
    expect(refusal("The organiser hasn't finished connecting their bank yet")).toEqual({
      ok: false,
      error: "The organiser hasn't finished connecting their bank yet",
    });
  });

  it("isRefusal recognises it and nothing else", () => {
    expect(isRefusal(refusal("no"))).toBe(true);
    expect(isRefusal({ ok: true, url: "https://x" })).toBe(false);
    expect(isRefusal({ ok: false })).toBe(false);
    expect(isRefusal(undefined)).toBe(false);
    expect(isRefusal(null)).toBe(false);
    expect(isRefusal({ saved: 1, skipped: 0 })).toBe(false);
  });
});

describe("refusalsReturned", () => {
  it("passes a success straight through", async () => {
    await expect(refusalsReturned(async () => ({ ok: true as const, n: 3 }))).resolves.toEqual({ ok: true, n: 3 });
  });

  it("turns a UserFacingError into a refusal carrying its sentence", async () => {
    await expect(
      refusalsReturned(async () => {
        throw new UserFacingError("Not attending this match");
      }),
    ).resolves.toEqual({ ok: false, error: "Not attending this match" });
  });

  it("still throws anything else, so internal errors never reach the page as text", async () => {
    await expect(
      refusalsReturned(async () => {
        throw new Error("connection terminated unexpectedly");
      }),
    ).rejects.toThrow("connection terminated unexpectedly");
  });

  it("a UserFacingError is still an Error, so code that reads .message keeps working", () => {
    const e = new UserFacingError("x");
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toBe("x");
  });
});

describe("callAction (what the page shows)", () => {
  it("a success comes back as the value", async () => {
    await expect(callAction(async () => ({ ok: true as const, url: "https://pay" }), "Couldn't start payment")).resolves.toEqual({
      ok: true,
      value: { ok: true, url: "https://pay" },
    });
  });

  it("a returned refusal shows its own sentence", async () => {
    await expect(
      callAction(async () => refusal("The organiser hasn't finished connecting their bank yet"), "Couldn't start payment"),
    ).resolves.toEqual({ ok: false, message: "The organiser hasn't finished connecting their bank yet" });
  });

  it("a thrown error shows the page's fallback, never the thrown text", async () => {
    // In a production build the thrown text is Next's generic line.
    await expect(
      callAction(async () => {
        throw new Error("An error occurred in the Server Components render.");
      }, "Couldn't start payment"),
    ).resolves.toEqual({ ok: false, message: "Couldn't start payment" });
  });

  it("an action that returns nothing (void) is a success", async () => {
    await expect(callAction(async () => undefined, "Failed")).resolves.toEqual({ ok: true, value: undefined });
  });
});
