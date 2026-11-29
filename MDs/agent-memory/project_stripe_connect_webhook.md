---
name: project-stripe-connect-webhook
description: Stripe Connect DIRECT charges need a Connected-accounts-scoped webhook; a platform-scoped one silently receives nothing
metadata: 
  node_type: memory
  type: project
  originSessionId: cfc3ced9-56ea-483f-99f9-21b4fd308802
---

MatchTime payments are **direct charges on the collector's connected account** (`{ stripeAccount }`), so `checkout.session.completed` fires on the **connected account**, NOT the platform account. A webhook endpoint scoped to **"Your account"** (platform) will therefore receive **zero** of these events — card payments never auto-mark as paid, with no error anywhere. Hit 2026-06-09: the live endpoint `we_1TgQL6…` was platform-scoped (0 deliveries all week) while card charges succeeded. Stripe **locks the account-vs-connected scope at creation** (not editable on an existing endpoint).

**The rule:** for Connect direct charges, the webhook MUST be a **Connected accounts** destination. When debugging "payment succeeded but app didn't update", check the endpoint's **Event deliveries count** — not just that an endpoint exists.

**Live config (Cressoft platform `acct_1TeMnhGWf71DV2cF`, Stripe LIVE mode):** the webhook that matters is **`we_1TgYEOGWf71DV2cFhK8jA4ct`** "MatchTime production (connected accounts)" → `https://matchtime.ai/api/stripe/webhook`, Connected-accounts scope, events `checkout.session.completed` + `checkout.session.async_payment_succeeded`. Its signing secret is in Vercel `STRIPE_WEBHOOK_SECRET` (prod). The old platform-scoped `we_1TgQL6…` is dead weight (we create no platform-account checkouts) — safe to delete. `src/app/api/stripe/webhook/route.ts` verifies with the single `STRIPE_WEBHOOK_SECRET` = the connect endpoint's. Verified live: £1 card → `paidAt` auto-stamped, `cs_live_…`, delivery `200`. See [[project-payments-stripe]].
