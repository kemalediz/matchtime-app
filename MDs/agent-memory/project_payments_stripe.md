---
name: project-payments-stripe
description: "MatchTime per-match Stripe payment system — canonical prod URL, Stripe mode, the onboarding gate that blocks live charges"
metadata: 
  node_type: memory
  type: project
  originSessionId: cfc3ced9-56ea-483f-99f9-21b4fd308802
---

Per-match payment collection (built/shipped 2026-06-03→04). Players get a DM'd pay link after each match; pick Pay-by-Bank (cheapest), Card, or Pay-the-collector-directly (no fee, surcharge-safe: card is the standard price, others are discounts). Money goes straight to the collector via **Stripe Connect (Express)** — MatchTime never holds funds.

**Revenue: platform fee = 1% of base per Stripe-rail payment (live 2026-06-08, commit bf636bb).** `PLATFORM_FEE_RATE = 0.01` in `src/lib/payments.ts`, skimmed via Stripe `application_fee_amount` on the connected-account **direct charge** (set in `createCheckoutSession`, stripe.ts) and threaded through `payByMethod` via `platformFeePence(base, method, qty)`. Kemal's decision: don't charge coordinators — monetise the player-side transaction; fee is 1% of base (8p on £8), NOT flat 10p (an earlier d18775e tried flat 10p + flat uplifts; superseded). Pricing is now an **exact per-transaction gross-up** (not flat uplifts): `totalForMethod` computes `G = (base·qty + stripeFixed + platform)/(1−stripePct)` ceil-to-1p, so the player pays exactly base + real Stripe fee + 1%, the collector nets exactly base (only the ≤1p penny-rounding falls to the collector, never short). Stripe UK rates baked in: card 1.5%+20p, pay-by-bank 0.5%+20p. `totalForMethod` is the single source of truth — imported by BOTH the server action and the `pay-options.tsx` client so the button total always equals the Stripe charge. Example £8: Pay by Bank £8.33, Card £8.41. "direct" (cash) carries no fee (off-platform). To reprice, change the one `PLATFORM_FEE_RATE` constant. No real org collected payments when this landed, so no live price change.

Test setup (test org "MatchTime Test (payments)" `cmpzmlt1o0000gv9kf3rutpd9`, collector=Kemal [number removed], Connect onboarded test-mode `acct_1TecqIK1LisBZ8J7`, chargesEnabled=true): seed a just-played match (date within last 4 days, feePerPlayer=null) → Kemal DMs the bot a fee → ✅ → pay link → pay with test card 4242. The collector fee-capture only fires for ALREADY-PLAYED matches (`FEE_CAPTURE_WINDOW_MS`=4 days, date ≤ now), so an upcoming match won't trigger it.

**Canonical prod domain is `https://matchtime.ai`** (NEXTAUTH_URL in Vercel prod). The `*.vercel.app` aliases have Deployment Protection → 401 on everything (including the Stripe webhook), so always smoke-test against matchtime.ai, not the deployment URL.

**LIVE since 2026-06-09 on Sutton FC.** Stripe is now in **LIVE mode** (`sk_live_…`); real money. First real charge verified (£1 card → auto-marked paid, `cs_live_…`). Platform account `acct_1TeMnhGWf71DV2cF`. The webhook that matters is the **Connected-accounts**-scoped one — see [[project-stripe-connect-webhook]] (a platform-scoped endpoint silently gets nothing for direct charges; this bit us). STRIPE_SECRET_KEY / STRIPE_PUBLISHABLE_KEY / STRIPE_WEBHOOK_SECRET in Vercel prod env (Kemal updates env via the Vercel dashboard — don't paste live keys through chat).

**Sutton FC** (`sutton-fc`, org `cmnnwhdx30000zfr85q18lyy9`): collection ON, collector = **Kemal** (`cmn5vhtp2000004ifh4dqbsym`), connected account `acct_1TgVO8KC83hTt3wd`, `chargesEnabled=true`. The collector is picked in **Settings → Payments** now (dropdown → `setPaymentHolder`); was script-only before. Test org `mt-test-payments` uses `acct_1TgRuoGu55tcc286`; e2e card = `4242 4242 4242 4242` (test mode) — but Sutton is live.

**Pay by Bank is HIDDEN** from the player menu (commented-out push in `/pay/[matchId]` `Methods`; org toggle/pricing/`payByMethod` still wired — one-line revert) — it was unreliable on connected accounts. Players see **"Card, Apple or Google Pay"** + **"Pay the collector directly"**. Card auto-marks via webhook; direct = collector ticks off at `/collect/<matchId>`.

**Collector is excluded from the pay flow** (they collect, don't pay): `releaseMatchPayments`, the chaser, the `/collect` roster, and the fee-prompt headcount all skip `paymentHolderId`. So a 14-squad → **13** links. Card charge carries a collector-facing PaymentIntent `description` = "<name> - <day Month>" so the collector can tell who paid.

**Payment TRACKING (`paymentTrackingEnabled`) ≠ Payment COLLECTION (`paymentCollectionEnabled`).** Tracking = legacy group-poll "who paid?" chaser (noisy, disabled on Sutton). Collection = the Stripe flow. Keep tracking OFF, collection ON.

Flow code: collector DMs the fee → `handleCollectorFeeReply` (payment-flow.ts, called from dm-reply) echoes a confirm → on ✅ `releaseMatchPayments` DMs each player (except collector) a `/pay/<matchId>` link. Scheduler asks the collector at match-end (`fee-ask`) and runs a daily method-aware chaser (`pay-chase`), both gated on `paymentCollectionEnabled`. Collector fee replies arrive as `@lid` DMs now — see [[project-whatsapp-lid-dms]]. Full session writeup: repo `MDs/SESSION-HANDOFF-2026-06-09-payments-golive.md`. See [[feedback-ship-workflow]].
