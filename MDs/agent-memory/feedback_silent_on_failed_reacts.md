---
name: feedback-silent-on-failed-reacts
description: "If MT cannot react (tick) to a message it must stay SILENT in the group; never post a 'WhatsApp won't let me add my reactions' text, and never bake a time-of-day greeting into copy"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-09-16T15:17:47.024Z
---

**Kemal, 2026-09-16, after the outage recovery posted this to the live group:**

> ⚠️ WhatsApp won't let me add my usual reactions right now, so here it is in words:
> ✅ In: Elvin, Kemal Ediz, Mustafa, Abid Kazmi, Najib

His words: *"no, no never that message again, let it go silent if reactions can't be put, fix the code to enable it but no silly messages like 'WhatsApp won't let me add my reactions'"*. And the same hour: *"don't send another message in the group as enough messages are sent already."*

**Why:** a text saying the bot cannot react reads to players as the bot being broken, which is worse than a missing tick. The group's tolerance for bot messages is low; each extra one costs trust. The tick is the acknowledgement; if it cannot land, nothing should.

**How to apply:**
- A failed react is logged (`CRITICAL … reaction(s) could not be delivered`) and counted (`reactFailures`) so bot-health emails Kemal, and produces **no group message**. The text catch-up (`react-fallback.ts`, `handleFailedReacts` send path) is deleted as of PR for the 1.34.7 react fix.
- Fix the CAUSE of failed reacts (on 2026-09-16: the bot read `window.Store.Msg` in-page, which whatsapp-web.js 1.34.7 no longer exposes; use the library's own `msg.react()`), never paper over it with words.
- Same family: **no time-of-day greeting baked into copy** ("Morning all", "Quick 5pm update"). Posts fire at unexpected hours after outages and claim re-issues. Drop the greeting rather than make it clock-aware. See [[project_whatsapp_layer_outages]].
- When re-issuing consumed claims or replaying missed messages after an outage, first ask what the group will SEE, and pre-claim any roster/squad post key (e.g. `<matchId>:evening-update:<day>`, `<matchId>:squad-locked`) that would duplicate an announcement.
