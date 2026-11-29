---
name: project-whatsapp-layer-outages
description: "whatsapp-web.js breaks whenever WhatsApp ships a frontend change — diagnose the LAYER first, and never restart a bot that still half-works"
metadata:
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-09-16T13:30:29.994Z
---

**Three outages now (2026-08-28, 08-30, 09-16), all from WhatsApp updating its web frontend.** `whatsapp-web.js` injects code into a real browser page against WhatsApp's minified internals; when those move, calls throw single-letter errors (`r: r`, `t: t`) or `Cannot read properties of undefined/null` inside `Client.js`. Nothing in MatchTime's code is wrong when this happens.

**The rule that cost a day on 2026-09-16 (corrected):** a WhatsApp Web self-update is a page navigation; the library re-injects on it, and when that re-injection fails the failure is SWALLOWED (inside a puppeteer `exposeFunction` callback), so the process stays alive with `window.WWebJS` undefined. Inbound died too (its in-page listeners go with the navigation); there was no working half. What the restarts cost was the SESSION (`Client disconnected: LOGOUT`) and repeated re-pairing. Before restarting, write down what you have VERIFIED works, not what you assume. The fix that day was the library (1.34.6 -> 1.34.7), proven by a Pi probe that `window.WWebJS.getChat` is a function on the live build.

**Diagnose the layer first.** If the stack trace ends inside `whatsapp-web.js/src/Client.js`, it is the LIBRARY and pinning the web build cannot fix it. On 2026-09-16 three build pins were tried before a library version was. `MDs/whatsapp-web-version-pinning.md` says upgrading the library "is not a reliable fix" — that line sent the diagnosis the wrong way and is wrong, or badly incomplete.

**How to apply:** read `MDs/whatsapp-outage-2026-09-16-runbook.md` before running anything. Change ONE knob at a time (`WA_WEB_VERSION`, `WA_WEB_VERSION_CACHE_TYPE`, `WA_PAIR_PHONE`, the library version) and tabulate results. Prefer `WA_WEB_VERSION_CACHE_TYPE=local` with a build you can see in `.wwebjs_cache/` on the Pi — the remote wa-version archive prunes, and a 404 pin is a SILENT no-op. Stop the service rather than let it crash-loop `requestPairingCode`; hammering that endpoint risks the bot's number, which is worse than downtime.

**Two facts that mislead every time:**
- **`waMessageId` proves nothing.** NULL for every message this system has ever sent, including ones known delivered — the bot acks without it deliberately. Asserted as a delivery signal twice in one session. Real signals: the owner saw it, a reply arrived, a downstream row landed.
- **Failed sends are CONSUMED, not retried.** The Pi acks a failure as done ("acking to skip") because claim-on-dispatch is at-most-once. Every message attempted during an outage is permanently lost; recovering means deleting `SentNotification` rows, and only once sending works. Check the scheduler window first (rating DMs die at `hoursSinceMatch > 36`).

**Kemal's position (2026-09-16):** ratings and money must be settled before any Baileys migration, and he does not want players to see evidence that MT is broken (he declined manually sending rating links for that reason). See [[project_pi_deploy_and_duplicate_sends]] for why restarts only ever go through `scripts/deploy-pi.sh`.

**Expected cross-traffic (Kemal, 2026-09-17):** MatchTime's bot number ([number removed]) is used as a test contact by HomeTenant, so DMs to MatchTime from a sender named "HomeTenant" (e.g. `194210619764964@lid`) are HomeTenant test traffic. Ignore them; do not treat them as a bot loop or a player.

**Alerting, 2026-09-23: PARKED by Kemal.** The 20 to 22 Sept outage produced nine alert emails; all arrived, none were read ("i dont have time to look into them"). PR #81 (daily digest, one email a day, newest/worst first) merged as `d50535f` with `BotHealth.codeFirstSeenAt` applied first. A louder out-of-band page for "bot silent" (Pushover/ntfy, a HomeTenant WhatsApp, or Twilio SMS) was proposed and Kemal declined: *"don't worry i know when it is down, we will move to Baileys anyway so all good for now, park this work."* Do not re-propose it unprompted. Two known digest gaps, also parked: a rising capability count announces nothing and the names vanish once collapsed; and a DM whose contact lookup throws is swallowed as non-fatal and counted nowhere (the hole a fee reply fell into on 2026-09-22).
