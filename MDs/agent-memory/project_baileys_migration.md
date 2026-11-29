---
name: project-baileys-migration
description: "MatchTime moved from whatsapp-web.js to Baileys: LIVE on Baileys since 2026-09-23 22:57 BST; rollback path and follow-ups in the UPDATE section at the bottom"
metadata:
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-09-23T20:58:43.647Z
---

**Kemal, 2026-09-21:** *"i think we need to migrate to baileys if it is a bot problem. hometenant has been running on it and so far so good."* Triggered by the FOURTH whatsapp-web.js outage (2026-09-20 14:33 to 09-22, crash `onQRChangedEvent already exists` in `Client.inject`). The Sept 16 fix was a library upgrade; this time the Pi already ran **1.34.7, the latest published**, so there was nothing to upgrade to. Re-pairing on 09-22 restored inbound but participant-sync, group-enumeration, reaction-forwarding and message-recovery stayed degraded.

**Status 2026-09-22: every code phase merged, Baileys still switched OFF.** Plan `MDs/baileys-migration-plan-2026-09-21.md`. Phase 1 socket (#116), 2 driver seam over wwebjs (#117), 3 outbound + key serialiser (#118), 3b lifecycle/identity/inbound (#119, a phase the original plan forgot), 4 groups/participants/polls (#120). `whatsapp-bot/src/driver-select.ts` REFUSES `WA_DRIVER=baileys`; unset runs wwebjs byte-identically. Nothing deployed to the Pi from this work.

**Why HomeTenant proves less than it seems:** its Baileys driver DISCARDS groups (`drivers/baileys.ts:286`), and it uses no reactions, `groupMetadata` or participants. MatchTime is group-first. It also got every linked device on its number UNLINKED after ~100 directory lookups, so the MatchTime driver has a source test banning `onWhatsApp`, `executeUSyncQuery`, `getLIDForPN`, `getLIDsForPNs`.

**Kemal's LID concern (2026-09-21), and the bridge:** MatchTime identifies players by PHONE (69 of Sutton's 74 members have one; zero LIDs stored). Baileys speaks LIDs and has no `getContactById`. Bridge: `groupMetadata` returns each member with `lid` + `phoneNumber`; stored via `storeLIDPNMappings` on every roster read (Baileys ships `// TODO: Store LID MAPPINGS` and will not do it). A Phase 1 bug passed a bare number to `getPNForLID`, which Baileys silently skips via `isLidUser`, so every lookup returned null; fixed in 3b.

**Gates before any cutover:**
1. Run `whatsapp-bot/scripts/measure-group-phones.ts` (read-only, source-test enforced) on Sutton's group: effectively all 69 known phones must come back, or the migration STOPS.
2. Phase 5 shadow run on a THROWAWAY number and group, receive-only, sends hard-disabled. Kemal agreed to get a spare SIM/eSIM; remind him when Phase 5 is close, not before. First experiment: do messages sent while offline replay on reconnect, as `notify` or `append`? That decides whether `recoverGroupMessages` is rebuilt (it is NOT built for Baileys yet, so every Baileys open records message-recovery degraded).

**Operational rules for cutover:**
- Cut over on a WEDNESDAY morning, never near Tuesday 20:30 (Sutton's kickoff). Two clean match weeks before removing wwebjs.
- **Re-pairing is unavoidable** (Chromium profile vs Signal keys, not convertible).
- **Never cut over while a payment poll is open.** Baileys rc14 does NOT decrypt poll votes (the handler is inside a `/* */` block, `lib/Utils/process-message.js:576`), so we decrypt them ourselves; but votes on polls sent BEFORE cutover cannot decrypt, the secret lives in the old browser profile. Payment polls mark players paid (real money).
- Every bench offer's stored id has four parts including the bot's own JID; Baileys omits it on our sends but supplies it on reactions. Phase 3 stamps it on send, or every post-cutover bench 👍 would silently miss.

See [[project_whatsapp_layer_outages]], [[project_pi_deploy_and_duplicate_sends]], [[project_whatsapp_lid_dms]].

**UPDATE 2026-09-23 ~22:57 BST: CUT OVER. MatchTime is LIVE ON BAILEYS.** Kemal chose to cut over the same night after the shadow run (*"there is only 1 group and if it goes silent for a while, that is ok"*). Evidence that justified it, all on real Sutton traffic from a shadow on MatchTime's OWN number (third linked device, receive-only): phone gate 62/62; DM senders resolved to real phones where wwebjs sent LID digits (wwebjs dropped Kemal's fee reply, Abid's "Paid", and failed Erdal's stats-link DM with `No LID for user`, acked as done); a 503 auto-reconnected in 1s; session survived stop/start with no re-pair; no payment polls in use (last poll May, tracking off).

**How it runs now:** `matchtime-bot.service` (user davidediz), checkout `~/matchtime-bot` at `787745e`+, `.env` has `WA_DRIVER=baileys`, `WA_BAILEYS_LIVE=1` (PR #128; `WA_SHADOW=1` always wins if set), `BAILEYS_AUTH_DIR=/home/davidediz/mt-shadow-auth` (the shadow's paired session, reused, so no re-pair; the odd name is historical, do NOT delete it). First minute: participant sweep 63/63 with phones (broken on wwebjs since 7 Jul), "Nunu: In" matched to Elnur Mammadov by phone, heartbeat live, `degraded=[]`.

**ROLLBACK (one minute, no re-pair):** the old whatsapp-web.js device is still LINKED but stopped, session intact at `~/matchtime-bot/whatsapp-bot/.wwebjs_auth` (183M). Saved in `~/cutover-rollback-2026-09-23/`: `live-commit.txt` (`ba5d3d4`) and `live.env`. To roll back: `git checkout ba5d3d4` in `~/matchtime-bot`, restore `live.env` as `whatsapp-bot/.env`, `sudo sh scripts/deploy-pi.sh`. Tell Kemal NOT to remove the old linked device until Baileys has run cleanly through a Tuesday match. The shadow checkout `~/mt-shadow` is stopped and can be removed later.

**Known follow-ups (not fixed at cutover):** first real mention, reminder and poll sends through Baileys unmeasured; a group send hit during a reconnect is lost (scheduler never releases on `NotConnectedError`); no `unhandledRejection` handler; each reconnect re-runs roster sync and catch-up (idempotent; tiny double-✅ race); offline-replay question still open (restart catch-up served 0 so far with no traffic in the gaps).

**Confirmed live 2026-09-23 ~23:00:** the first ✅ reaction sent through Baileys landed on "Nunu: In" (Kemal saw it). The core loop (identify, register, reply, tick) works on Baileys. Still to observe: the first mention, the first scheduled group post (next 17:00 evening update), and DM replies the old bot dropped (collector fee reply, player "Paid").

**UPDATE 2026-09-30:** Baileys ran cleanly through the Tuesday 29 Sept match. Kemal REMOVED the old whatsapp-web.js linked device, so the one-minute rollback to `ba5d3d4` no longer exists (it would need a re-pair). `~/cutover-rollback-2026-09-23/` and `.wwebjs_auth` on the Pi are now dead weight and can be cleaned up. Kemal confirmed MatchTime's own phone is on and online (it serves WhatsApp's resend requests for undecryptable messages, see PR #150).
