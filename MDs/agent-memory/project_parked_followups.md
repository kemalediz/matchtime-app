---
name: project-parked-followups
description: "MatchTime follow-ups — both resolved (short magic links 2026-06-05; mt-test-payments teardown 2026-06-12). Only trace left: optionally delete the test Stripe connected account."
metadata: 
  node_type: memory
  type: project
  originSessionId: cfc3ced9-56ea-483f-99f9-21b4fd308802
---

**Short magic-link DMs — DONE (2026-06-05, commit d0ce116).** DMs use `/r/<code>` short links; `ShortLink` table + `src/lib/short-link.ts` + `/api/r/[code]` + `/r` page (legacy `.`-tokens still work). See [[project-payments-stripe]].

**Tear down `mt-test-payments` — DONE (2026-06-12).** `scripts/teardown-pay-test.ts` wiped the test org (`cmpzmlt1o0000gv9kf3rutpd9`) + fictitious Test Player Two (`[number removed]`); verified gone, real orgs/user intact. The teardown uses `wipeOrg` (`src/lib/wipe-org.ts`), strictly org-scoped.

**Only remnant (optional, trivial):** the test org's Stripe Express connected account `acct_1TgRuoGu55tcc286` still exists on Stripe pointing at the deleted org — harmless; delete manually in the Stripe dashboard (Connected accounts) if desired. Nothing else parked here.
