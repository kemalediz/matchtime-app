---
name: feedback-no-session-set-on-prod-pooler
description: "Never run session-level SET (e.g. default_transaction_read_only) on MatchTime's prod DATABASE_URL: Supabase's Supavisor pooler leaks it into the live bot's connections"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-09-29T09:22:31.371Z
---

**2026-09-29:** a prod write failed with "cannot execute DELETE in a read-only transaction". A pooled backend (Supavisor, started 07:57:56 UTC) had `default_transaction_read_only=on`, almost certainly from a "read-only" investigation that used a session-level SET through `DATABASE_URL` (the pooler). Terminated it via `DIRECT_URL` with `pg_terminate_backend`; fresh backends read `off`.

**Why:** the pooler shares backends, so a session setting outlives the script and can make the live bot's writes fail silently.

**How to apply:** every brief that lets an agent query prod must say "plain SELECTs, or `BEGIN READ ONLY; ...; COMMIT;` in ONE transaction; never a session-level SET". To check for leaks: `psql "$DATABASE_URL minus ?pgbouncer" -Atc "show default_transaction_read_only"` several times; fix by terminating `application_name='Supavisor'` backends via `DIRECT_URL`. Related: [[project_pi_deploy_and_duplicate_sends]] (the DB looking healthy is not proof the live path works).
