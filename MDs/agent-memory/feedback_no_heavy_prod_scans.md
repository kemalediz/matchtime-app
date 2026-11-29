---
name: feedback-no-heavy-prod-scans
description: "Review/build agents must not run heavy scans on production (whole-table text searches, COPY of many tables, long replays); use small targeted SELECTs or a local copy. Supabase Disk IO budget warning 17 Nov 2026"
metadata:
  type: feedback
---

Supabase sent a Disk IO budget warning (17 Nov 2026 01:40) for the production project. The MatchTime DB is tiny (39 MB, ~100% cache hit), but pg_stat_database shows ~1 TB of temp files written since Feb (work_mem 2 MB), and pg_stat_statements held whole-table text scans like `with h as (select to_jsonb(x) ... where regexp_replace(x::text ...) like ...)` that came from review agents' "search every table for a marker" checks run against production, plus reviewers COPYing many prod tables for replays.

**Why:** small Supabase instances have a daily disk-IO burst budget; heavy ad-hoc scans burn it and can throttle the live bot.

**How to apply:** in every agent brief that allows read-only prod access, say: small targeted SELECTs only; no whole-table text scans, no COPY of many tables, no long replays against production. Privacy sweeps and replays run on the local harness or a single small dump. Related: [[feedback-no-session-set-on-prod-pooler]].
