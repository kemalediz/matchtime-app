/**
 * THE ADMIN MATCH-DAY PAGES NEVER SHOW A THROWN ACTION'S MESSAGE (2026-12-04).
 *
 * In a production build Next replaces the message of an error thrown by a
 * server action with "An error occurred in the Server Components render".
 * These pages toasted `err.message`, so an organiser saw that line instead
 * of the reason. Each now calls its actions through `callAction`
 * (lib/action-result.ts): a returned refusal shows its own sentence, a
 * thrown error shows the page's fallback.
 *
 * Source-level on purpose: the pages are client components driven by
 * server actions, and the e2e specs run them for real.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const FILES = [
  "src/app/admin/matches/bulk/bulk-confirm-form.tsx",
  "src/app/admin/matches/[matchId]/cancel/page.tsx",
  "src/app/admin/matches/[matchId]/switch-format/page.tsx",
  "src/app/admin/matches/[matchId]/teams/page.tsx",
  "src/components/match/add-player-to-match.tsx",
  "src/components/match/carry-over-squad-button.tsx",
  "src/components/match/move-up-from-bench-button.tsx",
  "src/components/match/not-played-button.tsx",
  "src/components/match/remove-from-match-button.tsx",
  "src/components/match/score-entry-panel.tsx",
];

const read = (rel: string) => readFileSync(path.join(process.cwd(), rel), "utf8");

describe("admin match-day pages", () => {
  it.each(FILES)("%s never shows a caught error's message", (rel) => {
    const src = read(rel);
    expect(src).not.toMatch(/\b(err|e|error)\.message\b/);
  });

  it.each(FILES)("%s calls its server actions through callAction", (rel) => {
    const src = read(rel);
    expect(src).toMatch(/import \{[^}]*\bcallAction\b[^}]*\} from "@\/lib\/action-result"/);
  });

  it("carry over: a failure says it failed, not 'Nobody to carry over'", () => {
    const src = read("src/components/match/carry-over-squad-button.tsx");
    expect(src).toMatch(/callAction\(\(\) => carryOverLastSquad\(matchId\), labels\.failed\)/);
    expect(src).toMatch(/failed: s\.carry_over_failed/);
  });
});
