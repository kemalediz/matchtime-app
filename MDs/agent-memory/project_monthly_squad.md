---
name: project-monthly-squad
description: Monthly squad mode (Vets MNF prospect): all slices 1-6 merged and live 2026-10-06 (off unless a club switches to monthly); needs Vets organisers to add MatchTime
metadata:
  type: project
---

Plan: `MDs/monthly-squad-plan-2026-10-05.md` (with "as built" and "Changed after review" blocks). Kemal accepted D1-D6 as recommended and wanted to start in October, so the build order was 1, 2, 5, 3, 4, 6 with a mid-month start.

Live (per-club, `squadMode` weekly by default; all 3 existing clubs weekly): #199 list reader + "can't play" header fix, #200 data model/settings//admin/months/mid-month start (migration applied), #201 weekly flow (regulars auto in, credits, bench then PAYG pool, list post in their format), #202 month sign-up ("IN FOR <MONTH>", pasted list, /month page), #203 price, claimed vs collector-confirmed payments (PAID ALL / PAID n / PAID NONE answer only the digest shown), reminders. Slice 6 (#205: credits ledger page, cancelled-week credits, leavers owed/refunds, share change, month close + summary, away-weeks page, collector page /month/collect; migration applied incl. partial unique index SquadCredit_one_live_per_game, re-run prisma/sql/monthly-squad-check.sql after any `prisma db push`) merged 2026-10-06. **All seven-slice plan is complete except optional slice 7 (card payment for the month).**

**Why:** Vets MNF runs on monthly prepaid regulars + PAYG fill-ins + credits in arrears; their pasted lists were unreadable by the weekly flow.

**How to apply:** money/shared-path slices needed 3-4 adversarial review rounds each before merge (each round found real bugs: phantom players from any pasted list, stray "ok" releasing fees, PAID ALL confirming unseen claims, mid-month game counts). Keep that. No AI in any slice. Known gaps: bare "IN" as a reply to the list needs a Pi change (quotedBody); a "paid" DM before a price is set falls to the per-match path. Kemal must get Davide/Shane to sign up and add MatchTime. See [[project-open-work-2026-10-05]].
