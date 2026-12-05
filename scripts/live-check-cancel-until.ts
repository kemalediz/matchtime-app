/**
 * NO GAMES UNTIL A DECLARED DATE: THE PAID CHECK (2026-12-05). Each case
 * ONCE through the real router (players' group, or the organisers' group
 * with its header and context) and the real admin extractor, as production
 * reads it; a DM skips the router. NOW is Saturday 5 December 2026, the day
 * Monday night vets asked.
 *
 *   until:<day>     cancel_match, every game, the last day off
 *   ask             cancel_match, every game, no clear date (MatchTime asks)
 *   back:<day|"">   restore_match, every game, the first day back ("" = now)
 *   one-cancel      cancel_match for one game (never every game)
 *   one-restore     restore_match for one game
 *   break           season_break (whole months named)
 *   not-range       anything but a range
 *
 * Spends ANTHROPIC_API_KEY_DEV only (refuses without it). No database,
 * sends nothing. Prints each case, the calls made and the cost.
 *
 *   node --env-file=.env ./node_modules/.bin/tsx scripts/live-check-cancel-until.ts [--first]
 */
import { spendDevApiKeyOrExit } from "../e2e/helpers/dev-api-key.ts";
import { anthropicModel, type PipelineModel } from "../src/lib/pipeline/llm.ts";
import { routeBatch } from "../src/lib/pipeline/router.ts";
import { extractForRoute } from "../src/lib/pipeline/extractors.ts";
import { organisersContext } from "../src/lib/admin-group-context.ts";

const MAX_USD = 0.4;
spendDevApiKeyOrExit("the cancel-until live check");
let calls = 0;
let usd = 0;
const inner = anthropicModel();
const model: PipelineModel = {
  name: "metered",
  async complete(req) {
    if (usd >= MAX_USD) throw new Error(`stopped at $${MAX_USD}`);
    const r = await inner.complete(req);
    calls++;
    usd += r.costUsd ?? 0;
    return r;
  },
};
const NOW = new Date("2026-12-05T21:18:00Z");
type Where = "PG" | "HQ" | "DM";
interface Case { text: string; where: Where; want: string }
const CASES: Case[] = [
  { text: "@Match Time cancel all games until 11 January", where: "HQ", want: "until:2027-01-11" },
  { text: "@Match Time cancel all the games until the 11th of January", where: "PG", want: "until:2027-01-11" },
  { text: "@Match Time no football until February", where: "HQ", want: "until:2027-01-31" },
  { text: "@Match Time 11 Ocak'a kadar tüm maçları iptal et", where: "HQ", want: "until:2027-01-11" },
  { text: "@Match Time şubata kadar maç yok", where: "PG", want: "until:2027-01-31" },
  { text: "cancel every game until 11 January", where: "DM", want: "until:2027-01-11" },
  { text: "@Match Time no games until January or February, not sure yet", where: "HQ", want: "ask" },
  { text: "@Match Time we're back from 4 January", where: "HQ", want: "back:2027-01-04" },
  { text: "4 Ocak'tan itibaren dönüyoruz", where: "DM", want: "back:2027-01-04" },
  { text: "@Match Time the break is over, games are back on from now", where: "HQ", want: "back:" },
  { text: "@Match Time cancel Monday", where: "HQ", want: "one-cancel" },
  { text: "@Match Time it's back on", where: "HQ", want: "one-restore" },
  { text: "@Match Time no football in January", where: "HQ", want: "break" },
  { text: "are we playing in January?", where: "DM", want: "not-range" },
  // A player back from a holiday is attendance, never the club's break over.
  { text: "@Match Time I'm back from 4 January, count me in then", where: "PG", want: "not-range" },
  { text: "back from holiday on the 4th, I'm in for Monday", where: "PG", want: "not-range" },
  // Review of 2026-12-05, item 2: only everyGame makes a range, so a day
  // said for ONE game stays one game.
  { text: "@Match Time cancel the game on the 14th", where: "HQ", want: "one-cancel" },
  { text: "@Match Time Tuesday's game didn't happen, cancel it", where: "HQ", want: "one-cancel" },
  { text: "@Match Time uncancel Friday the 11th", where: "HQ", want: "one-restore" },
  { text: "@Match Time 14 Aralık'taki maçı iptal et", where: "HQ", want: "one-cancel" },
  { text: "@Match Time no games until 11 January", where: "HQ", want: "until:2027-01-11" },
];

function reading(f: { action?: string; everyGame?: boolean; untilDate?: string; backFrom?: string } | null): string {
  if (!f) return "none";
  if (f.action === "cancel_match") return f.everyGame ? (f.untilDate ? `until:${f.untilDate}` : "ask") : "one-cancel";
  if (f.action === "restore_match") return f.everyGame ? `back:${f.backFrom ?? ""}` : "one-restore";
  if (f.action === "season_break") return "break";
  return f.action ?? "none";
}

async function main() {
  const from = process.argv.find((a) => a.startsWith("--from="));
  const list = process.argv.includes("--first") ? CASES.slice(0, 1) : from ? CASES.slice(Number(from.slice(7))) : CASES;
  let pass = 0;
  for (const [i, c] of list.entries()) {
    const id = `c${i}`;
    let route: string | null = "admin_ops";
    if (c.where !== "DM") {
      const r = await routeBatch(
        model,
        [{ id, authorName: "Kemal", body: c.text, ...(c.where === "HQ" ? { organisers: { context: organisersContext({ pending: [], recent: [] }), senderIsOrganiser: true } } : {}) }],
        { floor: true },
      );
      route = r.routes[0]?.route ?? null;
    }
    let got = "not-admin";
    if (route === "admin_ops") {
      const ex = await extractForRoute(model, "admin_ops", { id, body: c.text, authorName: "Kemal", tagged: true, history: [], lastBotPost: null, now: NOW });
      got = reading(ex.facts.kind === "admin" ? ex.facts : null);
    }
    const ok = c.want === "not-range" ? !/^(until|ask|back)/.test(got) : got === c.want;
    if (ok) pass++;
    console.log(`${ok ? "PASS" : "FAIL"} ${c.where} ${JSON.stringify(c.text)} routed ${route} read ${got} (want ${c.want})`);
  }
  console.log(`\n${pass}/${list.length} as expected. ${calls} live calls, cost ≈ $${usd.toFixed(4)}`);
}
main().catch((e) => {
  console.error(e);
  process.exit(1);
});
