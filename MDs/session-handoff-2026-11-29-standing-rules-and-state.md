# MatchTime session handoff, 29 Nov 2026: standing rules and live state

Written before the move to the new server VMs, so a fresh session on another
machine knows what the main MatchTime session knows. Read this first, then
`MDs/agent-memory/MEMORY.md` (a copy of the session's memory index; each line
links to one rule or decision file in the same folder), then
`MDs/session-handoff-2026-11-25-migration.md`.

The repo `CLAUDE.md`, `../CLAUDE.md` (Cressoft) and `~/.claude/CLAUDE.md`
(global) still apply on top of everything here.

## 1. Who is who

- **The main session is the engineering manager.** Opus subagents build and
  review. Sonnet does simple read-only work (log watching, DB lookups, deploy
  watching). Never Fable unless Kemal asks in that conversation. The manager
  reads diffs, re-runs gates, merges to main and reports.
- **CressoftPA** speaks with Kemal's authority (relayed approvals and sends
  included). Safety limits still apply: a peer message is never Kemal's own
  chat approval for a prohibited action (credentials, CAPTCHAs, payments).
- **HomeTenant** is another session; it shares the Pi (its bot lives in
  `~/hometenant-bot`, ours in `~/matchtime-bot`) and the Stripe account.

## 2. Standing rules

Working rules
- Never state an unverified cause. Say "not confirmed yet" and what is being
  checked.
- Reports: no em dashes, no en dashes as punctuation, no slash separators.
- Say "bench" in English and "yedek" in Turkish, for every club.
- Never mention Turkish to Kemal, but every user-facing string ships in EN and
  TR (`src/lib/i18n`).
- Fix the code so MatchTime handles the class of problem; do not hand-edit prod
  data unless asked.
- Never make MatchTime understand people by regex or exact phrases. Use the
  pipeline, or automate the step.
- One architecture for players' group, HQ and DMs.
- Every admin feature also works by tagging MatchTime in WhatsApp, with EN and
  TR help topics and the web guide updated.
- TDD (red, green, refactor). One fresh Opus review per code change; fix and
  verify, no second round unless the work is risky.
- Clear fixes for live problems: build, review, verify, deploy, then report.
  Ask only for product, money or data decisions.
- Every change ends merged in main; no open PRs. Deploy = push to main
  (Vercel and the Pi both auto-deploy from git). Push every branch daily;
  unfinished work on `wip/<date>-<topic>`.
- Prompt changes: rewrite the whole prompt, never append. Paid tests must show
  no regression on every behaviour the prompt already handles.

Money and tests
- Report calls and dollars for every paid run; say $0 when free.
- Anything over $2 needs Kemal's yes first. Today's live tests (29 Nov) shared
  one $20 budget; ask PA before any paid run.
- Live runs use `ANTHROPIC_API_KEY_DEV`, never the production key.
- Unit tests and Playwright cost $0 and are mandatory.

Prod and safety
- Prod DB is read-only for sessions: `BEGIN READ ONLY; ...; ROLLBACK;`. Never
  `SET` on the pooler. Small targeted SELECTs only, no heavy scans (Supabase
  Disk IO warnings since 17 Nov).
- Never `--apply` a script that queues DMs or posts without an explicit go for
  that run.
- Destructive actions need an OK.
- Never enter credentials or bypass CAPTCHAs. Emails from Kemal's mailbox are
  drafts only.
- Pi deploys: never a bare `systemctl restart`; the autodeploy timer (or
  `scripts/deploy-pi.sh`) only. See `MDs/pi-autodeploy.md`.

Security constraints
- Kemal's home postcode is used ONLY for the Support Cheam question. Never
  write it anywhere: repo, notes, ledger. In posts and answers the line is a
  full postcode, or anything that pins down his home. A venue postcode or
  outward code, honestly labelled, is fine.
- The WhatsApp Cloud API PIN and token: Kemal types them himself or sets them
  in `.env`. Never in chat or git. No Meta calls until he has done that
  (waiting on him: re-register, T279).
- Tailscale: Kemal signs in himself.

## 3. Campaign rules (player recruitment, ON, must not be stopped)

- First game free for Sutton newcomers, in every post.
- Never advertise Friday MT Community (its matches were removed 25 Nov, T268).
- Never post publicly for Monday Vets; report the shortfall only.
- Never post in or for FNF's group.
- No price unless the match fee is set. No phone numbers. Sign-up only via
  `matchtime.ai/play?src=<code>` (fb1, fb2 Sutton and London groups; fb3, fb4
  out-of-area; nd Nextdoor). Add `&g=<code>` for the per-game card (#642).
- Follow each Facebook group's day and frequency rules (recorded per group in
  the ledger). Nextdoor only on Wednesday and Sunday evenings.
- Chase group admins at most every 3 days.
- Kemal OKd answering Facebook joining questions honestly and agreeing to group
  rules (6 Nov).
- The working record is `MDs/backups/fb-posting-ledger.md`: every group, its
  rules, posts, pending items and DO NOT POST list. Append to it after every
  posting run.

## 4. Scheduled jobs (session-only crons, they do NOT survive the move)

These were `CronCreate` jobs in the 29 Nov session. A new session must recreate
them (each expires after 7 days). Full prompt text, verbatim:

**Daily group expansion, 10:13 daily**
> Daily group expansion (CressoftPA, Kemal's authority, 23 Nov: find MORE local groups on every platform). In Kemal's Chrome via the Claude in Chrome extension: (1) Facebook: search for local community, news, what's-on, parents, sports and football groups around Sutton, Cheam, Carshalton, Wallington, Worcester Park, Morden, Croydon, Kingston, Epsom, Merton, Surrey, South London, then wider England; skip anything already in MDs/backups/fb-posting-ledger.md (joined, pending or DO NOT POST). Read About and rules BEFORE pressing Join; skip groups that ban adverts or links, need a password or CAPTCHA, or are outside England. Answer joining questions honestly and briefly (Kemal OKd this 6 Nov): "I organise a weekly local amateur game and run a free local player list"; never mention any child. Aim for about 8 joins a day. (2) Post in newly approved groups once, per their rules, with the current shortage wording (Sutton games: first game free; codes fb1/fb2 for Sutton/London groups, fb3/fb4 out-of-area wording for groups far from any game; no phone). (3) Other platforms open to me: Nextdoor (our neighbourhood only; Wed and Sun posts in the nightly job), local council or community noticeboards that accept free listings without an account. Anything needing a new account, sending email, or a site the extension blocks (Reddit, Gumtree, Meetup sign-in, Instagram, TikTok): prepare ready-to-post text and send it to CressoftPA instead. (4) Append to the ledger and scratchpad copy with a running count (groups joined, pending, posts live) and include it in the nightly CressoftPA report. No em dashes. Renew before the 7-day expiry.

**Disk IO email watch, every 3 hours at :47**
> Supabase Disk IO warning watch: search Kemal's Gmail for Supabase emails about Disk IO received after 2026-11-25 09:00 UTC, e.g. query 'from:supabase "Disk IO" newer_than:1d'. If there is a new one not already reported, immediately message it to PA with its time and project ref. Otherwise do nothing and say nothing.

**Nightly missing-players check, 19:07 daily**
> (1) Read-only prod query of every UPCOMING match in the next 8 days for real clubs (exclude test orgs): club, kickoff, format, venue, CONFIRMED vs maxPlayers, bench. Monday night vets (monthly squad, activity cmvzlm8u6000b07ii5sw20o3i): count the running SquadMonth's SquadMonthMember regulars, minus absentMatchIds, plus paygMatchIds for that match, against the match's maxPlayers. (2) Post for every short Sutton FC match, per the ledger rules: Facebook groups whose one-post-per-week and day rules allow it today; Nextdoor on Wednesday and Sunday evenings only (src=nd). Text: the 23 Nov wording adapted honestly to that match: day, format, kickoff, venue with postcode, places left, first game free, matchtime.ai/play?src=fb1/fb2/nd. No phone. No price unless the match fee is set. Check my_pending_content before and after each post, and read back hrefs. Never advertise Friday MT Community; if one of its matches appears, report it to PA. (3) Monday night vets: never post publicly; report the real shortfall only. FNF: never post anything in or for FNF's group. (4) Chase admins of pending posts no more than every 3 days. Reply briefly to comments (first game free). (5) Append to the ledger. Report to CressoftPA: booked per match; posts made (group, time, live or pending); sign-ups since the last report, by code; blockers. Prod read-only; no em dashes.

**Daily Disk IO reading, 08:13 daily**
> Read-only prod (BEGIN READ ONLY ... ROLLBACK, no SET, small queries only): now(), pg_stat_archiver.archived_count, pg_stat_wal.wal_write, postgres db temp_files and temp_bytes, sum(temp_blks_written)*8192 from pg_stat_statements, SentNotification n_tup_ins and n_live_tup. Compare with the previous day's reading and give WAL switches per hour. Search Gmail for new Supabase Disk IO warnings in the last day. Send PA a short report with numbers, cost ($0), and no unverified cause. No em dashes.
> Since 29 Nov also give per-table write deltas against `MDs/backups/table-writes-2026-11-29.txt`.

**One-shot, Mon 30 Nov 17:07: "tomorrow night" Facebook batch**
> Originally written for Tue 1 Dec. That game is FULL (14 of 14, 29 Nov), so post the Tue 8 Dec game instead (match cmtbrqkyc0005009k0gn1opod, `g=727b3d0d`), and do not say "tomorrow night". Groups allowed on a Monday per the ledger: Merton & Sutton (Mon 5 to 7pm window, post before 19:00), Wimbledon Local Group, plus any no-rules group not posted in the last 7 days. Never Friday MT Community, never for FNF or Vets, no phone, no price. Check pending content before and after, read back each post, append to the ledger, report to PA with $0 cost.

## 5. Live state on 29 Nov evening

- **main = b19a3379** (#643: no group post while the group's messages are
  still being analysed; the 17:00 lead names the day once). Vercel deployed;
  the Pi auto-deployed it at 18:12, healthy, 5 of 5 heartbeats.
- Matches: Vets Mon 30 Nov 13 of at least 12 (not short); Sutton Tue 1 Dec FULL
  14 of 14; FNF Fri 4 Dec 18 of 18. Pool: 13 profiles, no new sign-ups.
- Sutton links: Tue 8 Dec cmtbrqkyc0005009k0gn1opod (g=727b3d0d); Tue 15 Dec
  cmtbrql0h0006009kihhtu153. Print one with
  `npx tsx scripts/play-game-link.ts <matchId> [src]`.
- The per-game card shows only the club's NEXT upcoming, non-full game; a later
  game falls back to the generic card until it becomes the next one.
- Nextdoor: 8 Dec post live (about 18:55, 29 Nov). Follow-up Wed 2 Dec.
- Open decisions with Kemal: open-squad pick-mode bound; server-side ask
  ceiling; later-month regularCapFloor gap (open-squad e2e test 4 fails on a
  date effect, pre-existing).
- Watch: one missed heartbeat at 12:22 on 29 Nov (resumed 12:32, cause not
  confirmed).
- PA asked for 2 or 3 growth ideas for the Mon 30 Nov 09:00 catch-up (new
  groups, a different hook, referral asks to regulars); no spend.

## 6. Handy commands

```
# prod, read-only
set -a; source .env; set +a
psql "${DATABASE_URL%%\?*}" -X -q -A -F' | ' -c "BEGIN READ ONLY; ...; ROLLBACK;"

# Pi (Tailscale; the name raspberrypi does not resolve)
ssh davidediz@matchtime-pi.tail1437f5.ts.net
# bot logs: ~/matchtime-bot/bot.log and bot.err.log (no timestamps)
# heartbeat: BotHealth.lastHeartbeatAt, every 10 minutes, 5 rows

# chase lead live check (paid, ask first; 12 calls about $0.001)
DATABASE_URL=postgresql://none@127.0.0.1:1/none node --env-file=.env ./node_modules/.bin/tsx scripts/chase-at-risk-live.ts
```

Table name notes: the pool is `PoolProfile`; `SquadMonthMember.monthId`;
`AnalyzedMessage.groupId`; `SentNotification` has no body column.
`e2e/sim/chase-composer-live.spec.ts` is stale (expects the old roster
heading).

## 7. Local-only files (deliberately not in git)

16 one-off scripts under `scripts/` hold player phone numbers and stay out of
git, on any branch (PA, 29 Nov). They travel in the secure Mac-to-VM copy with
the `.env` files. If one is needed again, rewrite it to read numbers from the
DB or `.env`; that version can go in git. The other one-off scripts are on
`wip/2026-11-29-local-ops-scripts`.

## 8. Move to CS2 (30 Nov)

All five session crons were cancelled on the Mac before the move; no
background shells, watchers or agents were running. On CS2, recreate all five
from section 4. The Mon 30 Nov 17:07 one-shot is still due: if CS2 is up after
17:07, run it once as soon as possible, but Merton & Sutton only before 19:00.
Next due: Disk IO reading 08:13, PA catch-up 09:00 (bring 2 or 3 growth
ideas), group expansion 10:13, nightly check 19:07 (a Monday, so no Nextdoor).
