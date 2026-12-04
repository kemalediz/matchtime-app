/**
 * The admin settings, clubs and organisations pages never show a thrown
 * error's message (2026-12-04).
 *
 * In a production build Next replaces the message of an error thrown by a
 * server action with "An error occurred in the Server Components render",
 * so `toast.error(err.message)` showed admins that line. A refusal the
 * admin can meet is RETURNED and shown through `callAction`
 * (src/lib/action-result.ts); anything thrown shows the page's own
 * fallback. This pins the client half for every page in this slice, from
 * the source, so a new catch that reads `.message` fails here.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

const ROOT = path.resolve(__dirname, "../../../..");
const FILES = [
  "src/app/admin/settings/page.tsx",
  "src/app/admin/clubs/billing-controls.tsx",
  "src/app/admin/clubs/club-buttons.tsx",
  "src/app/admin/clubs/graphics-template-controls.tsx",
  "src/app/admin/clubs/partner-controls.tsx",
  "src/app/admin/clubs/pool-controls.tsx",
  "src/app/admin/organisations/delete-org-button.tsx",
  "src/app/admin/organisations/dormancy-button.tsx",
  "src/app/create-org/legacy-form.tsx",
  "src/app/finish-setup/[sessionId]/FinishSetupForm.tsx",
  "src/app/onboarding/page.tsx",
  "src/components/settings/admin-channel-section.tsx",
];

describe.each(FILES)("%s", (file) => {
  const src = readFileSync(path.join(ROOT, file), "utf8");

  it("never shows a caught error's message", () => {
    expect(src).not.toMatch(/instanceof Error\s*\?\s*\w+\.message/);
    expect(src).not.toMatch(/catch\s*\((\w+)\)\s*\{[^}]*\b\1\.message/);
  });
});
