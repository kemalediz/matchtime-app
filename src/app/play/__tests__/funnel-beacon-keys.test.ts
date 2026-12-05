/**
 * The /play beacon's once-per-tab keys (2026-12-05). Each step is sent at
 * most once per tab session for the same link, guarded by its own
 * sessionStorage key. "loaded" (sent on load, before anyone touches the
 * page) gets a key of its own, so it never stops "opened" or "started"
 * from being sent, and the keys of "opened" and "started" are the ones
 * /play has used since 2026-11-03 and 2026-11-04, so a tab already counted
 * is not counted again after the deploy. The beacon itself, end to end, is
 * e2e/web/pool-funnel-steps.spec.ts.
 */
import { describe, expect, it } from "vitest";
import { poolFunnelStepKey } from "../funnel-beacon";

describe("poolFunnelStepKey: one key per step and link", () => {
  it("opened and started keep the keys /play has always used", () => {
    expect(poolFunnelStepKey("opened", "fb1", null)).toBe("mt-play-visit:fb1:");
    expect(poolFunnelStepKey("started", "fb1", "AB12cd")).toBe("mt-play-started:fb1:AB12cd");
    expect(poolFunnelStepKey("opened", null, null)).toBe("mt-play-visit::");
  });

  it("loaded has its own key, different from every other step's on the same link", () => {
    expect(poolFunnelStepKey("loaded", "fb1", "AB12cd")).toBe("mt-play-loaded:fb1:AB12cd");
    const keys = (["loaded", "opened", "started"] as const).map((step) => poolFunnelStepKey(step, "fb1", "AB12cd"));
    expect(new Set(keys).size).toBe(3);
  });

  it("another link is another key, for loaded as for opened", () => {
    expect(poolFunnelStepKey("loaded", "fb1", null)).not.toBe(poolFunnelStepKey("loaded", "fb2", null));
    expect(poolFunnelStepKey("loaded", "fb1", null)).not.toBe(poolFunnelStepKey("loaded", "fb1", "AB12cd"));
  });
});
