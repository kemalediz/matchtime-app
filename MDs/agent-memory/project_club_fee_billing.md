---
name: project-club-fee-billing
description: "Club fee billing (games played, in arrears, up to £9.99 incl VAT): all slices built and merged dark 2026-10-04; go-live pending Stripe test-mode run with Kemal"
metadata:
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-10-04T11:05:10.395Z
---

Plan: `MDs/club-fee-billing-plan-2026-10-01.md` (section 16 = go-live runbook). Merged dark (BILLING_ENABLED unset): B1-B5 (#179-#183, #182 needed a Pi deploy, done 2026-10-01), then the model changed (Kemal 2026-10-02) to **charge by games played in arrears**: fee = £9.99 x played/scheduled per club month, card on file, one Stripe invoice per month, no subscription. P1 (#187), P2 (#188), P3 (#189), P4 app+runbook (#191). **PR #190 holds only the public website/help copy, to merge on go-live day.**

Decisions (Kemal): first month free from approval; money collector owns the card (owner if none); no back-charging for months on Free, suspended, or with billing off; under 30p not charged; custom price = monthly max; suspend waives the month; Stop paying at month end; Sutton and every club with approvedAt null always exempt; UK only at first; fixed inclusive 20% tax rate.

AI caps (#178, live): $2/day for the first 30 days after approval, $1.50/day after (Sutton override 1.5); admins get one DM a day at the cap. AI_DAILY_CAP_DISABLED removed from prod 2026-10-01.

**How to apply:** every billing money PR got an adversarial review round (often 2-3) before merge; keep doing that. Migrations are applied to prod BEFORE merging (code selects new columns unconditionally). Stripe test-mode run DONE 2026-10-05 (CLI logged in to acct_1TeMnhGWf71DV2cF test mode; test product prod_VNjhVVajrxYiNU, inclusive rate txr_1UMyEAGWf71DV2cF5eI9QujI); its bugs fixed in #192. Retries: Stripe's own (BILLING_STRIPE_RETRIES=1), cron retries off. **LIVE since 2026-10-05:** BILLING_ENABLED=1, public copy shipped (#193). Live Stripe (acct_1TeMnhGWf71DV2cF, shared with HomeTenant's engineer payments!): product prod_VNvZlwjTBelulZ, inclusive 20% rate txr_1UN9h5GWf71DV2cFX9NSCEGa, default invoice tax ID GB112454354, invoice retries 4x within 1 week, billing webhook we_1UN9nQGWf71DV2cFBfVbCI4T (Your account, 7 events), old platform webhook deleted by Kemal. Customer receipt emails left OFF on purpose (would brand HomeTenant receipts 'MatchTime'). No billed club yet: only exempt clubs exist; first charge comes ~day 61 after the first self-join approval. Kemal delegated approvals to me (act on his behalf) but never type secrets/credentials. See [[project-self-join]].
