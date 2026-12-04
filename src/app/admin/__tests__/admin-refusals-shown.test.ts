/**
 * THE ADMIN LIST PAGES NEVER SHOW A THROWN SERVER ACTION'S MESSAGE
 * (2026-12-04).
 *
 * In a production build Next replaces the message of an error thrown by a
 * server action with "An error occurred in the Server Components render",
 * so a page that toasts `err.message` shows organisers that line instead
 * of the reason. These pages now call their actions through `callAction`
 * (lib/action-result.ts): a returned refusal shows its own sentence, a
 * thrown error shows the page's fallback.
 *
 * A source check, deliberately blunt: no `.message` read off a caught
 * error, and every page here goes through `callAction`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(__dirname, "../../../..");

const PAGES = [
  "src/app/admin/activities/page.tsx",
  "src/app/admin/block-bookings/block-actions.tsx",
  "src/app/admin/block-bookings/new/new-block-form.tsx",
  "src/app/admin/matches/bulk/bulk-confirm-form.tsx",
  "src/app/admin/players/page.tsx",
  "src/app/admin/players/positions/page.tsx",
  "src/app/admin/players/ratings/page.tsx",
  "src/app/admin/roster-survey/[id]/close-survey-button.tsx",
  "src/app/admin/roster-survey/[id]/response-row.tsx",
  "src/app/admin/unresolved/page.tsx",
];

describe.each(PAGES)("%s", (file) => {
  const src = readFileSync(path.join(ROOT, file), "utf8");

  it("never reads .message off a caught error", () => {
    expect(src).not.toMatch(/\b(err|e|error)\s+instanceof\s+Error\s*\?\s*\1\.message/);
    expect(src).not.toMatch(/\b(err|e)\.message\b/);
  });

  it("calls its server actions through callAction", () => {
    expect(src).toMatch(/import \{[^}]*\bcallAction\b[^}]*\} from "@\/lib\/action-result"/);
  });
});
