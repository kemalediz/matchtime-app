---
name: project-router-floor-on
description: "ROUTER_GATE_FLOOR_ENABLED=1 in Vercel prod since 2026-09-24 with the router rewrite (#132); the Sept doc saying the floor is pointless predates it"
metadata:
  type: project
---

**2026-09-24:** router prompt rewrite merged (#132, `fdc7f1d`) together with the deterministic floor switched ON (`ROUTER_GATE_FLOOR_ENABLED=1`, Vercel production). The floor now also reads emoji in names ("@Jesse👑 IN") and after the word ("In 👍", "Out 🤷‍♂️").

**Why:** the rewrite alone dropped "@Jordan IN" (Kemal signing a player in, right after telling him off for copy-pasting the list) to `none` 2/20 even after a prompt fix. `routeFloor` catches it deterministically. `MDs/router-accuracy-2026-09-11.md` §1.8 says the floor "rescues nothing"; that was measured against the OLD prompt and is no longer the reason to keep it off.

**Certification:** one full veto run with the floor on was 0/373, stats 48/48 (Kemal's cheap-plan rule, [[feedback_ask_before_live_llm_suites]]). Rollback: remove the Vercel env var and redeploy, or `git revert fdc7f1d`.

**Watch:** a mention the Pi fails to rewrite to "@Match Time" (raw bot LID digits + "in") would floor to other_att; the extractor must not register digits. See [[feedback_rewrite_prompts_not_append]].
