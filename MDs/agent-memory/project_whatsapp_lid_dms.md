---
name: project-whatsapp-lid-dms
description: "WhatsApp now sends 1:1 DMs as opaque @lid JIDs (no phone) — bot must resolve the real number via Contact.number, not @c.us"
metadata: 
  node_type: memory
  type: project
  originSessionId: cfc3ced9-56ea-483f-99f9-21b4fd308802
---

WhatsApp migrated 1:1 DMs to **privacy `@lid` JIDs** (e.g. `89485761081551@lid`) instead of `phone@c.us`. The `@lid` carries **no phone number**. This silently broke EVERY DM-driven MatchTime feature (collector fee replies, roster check-ins, bench confirms, DM Q&A, direct-pay confirms): the bot forwarded `phone=""`, and the server (`/api/whatsapp/dm-reply`) resolves the sender by phone first, then a pushname fallback **scoped only to users with an open roster survey** — so anyone else (e.g. a collector with no survey) fell through to "unknown sender" and the reply was dropped. Discovered + fixed 2026-06-09 (commit a4cbf3b) when Kemal's "£10.15" fee reply vanished.

**Fix (the rule going forward):** `msg.from.endsWith("@c.us")` is NO LONGER a safe way to get a DM sender's phone. In `whatsapp-bot/src/index.ts`, for any non-`@c.us` DM, recover the real number from `Contact.number` (via `msg.getContact()`) and forward it so the server's normal phone lookup works. There's a `[dm] resolved … phone=…` debug log on the Pi — if it ever shows `phone=?` for an `@lid` sender, `Contact.number` came back empty and a deeper LID→phone lookup is needed. Belt-and-braces server fallback in `dm-reply`: if still unresolved, match the pushname against money collectors (paymentHolderId users of collecting orgs, decisive-match only).

Any NEW feature that keys a DM sender off the JID phone MUST go through the contact-resolution step. See [[project-payments-stripe]], [[feedback-ship-workflow]] (bot changes need a Pi `git pull` + `systemctl restart matchtime-bot`, not just a Vercel deploy).
