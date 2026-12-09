## NO EMAIL, TEAMS OR WHATSAPP WITHOUT HUMAN APPROVAL (Kemal, 7 Dec 2026, after today's incidents; overrides every other rule in this file)
- No email (any mailbox: cressoft, hiring.team, personal, admin, any other), no Teams message and no WhatsApp message is sent by any session unless a human (Kemal, or the recruiter or person it is sent on behalf of) has approved that specific message. No automatic, scheduled or 'standing' sends of these. Prepare drafts instead: a Gmail draft, or the text in the My PA task, for a human to approve.
- Slack is the exception: Slack messages to Kemal's team are allowed.
- Clients are never messaged from Slack: absolutely forbidden. Drafts for clients go in My PA tasks only.
- Hilal and Kemal decide; when in doubt, draft and ask.
- For this session: queuing a BotJob DM, posting in a club's WhatsApp group, or running any script that queues WhatsApp messages counts as a send and needs that approval first.
- 'send' means send; 'draft' means draft (Kemal, 7 Dec 18:20): a session sends an email, Teams or WhatsApp message only after a human (Kemal, or the recruiter or person it goes out for) says 'send' for that specific message. On 'draft', or with no instruction, a session may prepare or auto-draft from what it knows, but never sends until a human confirms with 'send'.
- Not covered (Kemal, 7 Dec 18:20): LinkedIn replies to leads and the LinkedIn/Dripify campaigns keep running as usual without approval; the products' own automatic messages (MatchTime and HomeTenant WhatsApp bots, GHL stage emails, portal emails) carry on unchanged.

@AGENTS.md

Bus name: CS2/Pro - Matchtime

## Use subagents for long-running work — do simple things yourself (Kemal's rule, 2026-06-12; refined 2026-06-18)

Use subagents (the Agent/Task tool) for **long-running or substantial work** — multi-step builds, deploys, broad/multi-file investigations, data migrations, anything that takes a while or burns a lot of context. Run those in the background where possible so the main thread stays free to talk with Kemal and dispatch more work.

**Do NOT spin up an agent for simple, quick things — do them yourself in the main thread.** A one-file lookup, a single grep, a quick command, reading a config value, a small edit, or a fact you can grab in seconds: just do it inline. An agent for those is slower and wasteful.

- The test: would an agent meaningfully save time or context (long task, lots of files, parallelism)? If yes → agent. If it's a quick lookup or small change → do it directly.
- **ALWAYS use `model: "opus"` for EVERY subagent. NEVER use `model: "fable"`** (Kemal's rule, 2026-07-26). No exceptions: features, edits, investigations, deploys, config, content, and the hard, complex, concurrency, or architecture tasks too. Fable is retired for Cressoft work. `model: "opus"` resolves to the current Opus tier (Claude Opus 5 today), so it stays correct as newer Opus releases land.
- **The main session REVIEWS everything a subagent delivers** before it is accepted, merged, shipped, or reported to Kemal as done: read the diff, re-run the gates (`tsc`, tests, build) yourself, spot-check load-bearing claims. See parent `Cressoft/CLAUDE.md`.

## RULE (2026-10-18, supersedes "ask first" below for LLM changes): every LLM change gets real paid end-to-end tests, and every prompt change needs Kemal's side-by-side approval

Kemal, 2026-10-18: *"any LLM change should trigger end to end real life tests (paid)"* and *"Any change you do, show me the old prompt and the new prompt side by side so i can approve"*.

- A change to a prompt or to LLM behaviour ALWAYS runs real paid tests on the dev key, without asking first: the failing case(s) once, ONE full pass of every affected live suite (existing behaviours too), and the real end-to-end path (route + live model, no stub). Report calls and cost.
- The prompt change itself is shown to Kemal as OLD vs NEW side by side, with size before/after and what changed in meaning. **Since 2026-10-20 a rewrite we recommend ships after the main session's review without waiting for his approval** (Kemal: *"you don't need approval if you are recommending something"*), provided its paid tests show no regression against what is live; the page is still published so he can look afterwards. Ask him first only for a genuine product decision or a trade-off the tests expose.
- Prompts stay simple: one plain task, each output defined once, a few grouped EN/TR examples, and the CONTEXT (the facts the code already has) doing the work instead of more rules.
- Non-LLM changes (schema, UI, copy, crons, refactors) still never trigger live runs.

## RULE: live-LLM suites and dry runs need Kemal's approval, every time (Kemal, 2026-09-19; "ask first" superseded for LLM changes on 2026-10-18, see above)

**Never run `scripts/dryrun-pipeline.ts`, `npm run test:corpus`, `e2e/run.ts sim/`, or any other
suite that calls the real model, without asking Kemal first and getting a yes.** Both conditions
must hold: the change is a major one that touches the PROMPTS (router, extractor, composer,
classification, a new language), and Kemal approved that specific run in that conversation.

Schema changes, arithmetic, UI, copy, migrations, crons and refactors do NOT qualify, whatever
their size. The seven-slice club-scoped ratings rebuild needed zero live runs.

**Why:** September 2026 billed $184.60, and `MDs/llm-spend-september-2026.md` MEASURED that 98%
of it was our own harnesses, not the live bot. Production made **77** router calls all month;
the suites made about **18,500**. They shared the production API key, so the real cost of running
MatchTime (about $4 per club per month) was invisible underneath our testing. (The keys are
separate now, see the note at the end of this section. The approval rule stands regardless:
a separate key makes the spend visible, it does not make it free.)

**When a run is approved:** smallest subset that exercises the change, and report the number of
model calls made.

**Propose the cheap test plan by default (Kemal, 2026-09-24: "goingforward pick these test plans to
keep the costs low").** The shape: (1) the known failing case(s) run ONCE (Kemal, 2026-09-29: "run it only once, no need to run 20");
(2) ONE full pass of the relevant gate, not three; (3) the other affected groups once. Say
plainly what a single pass cannot prove (an occasional miss can slip through and would be caught
live). Propose three-run certification only if Kemal asks for it. On the router rewrite (#132) this
turned a $4.10 plan into a $1.45 one.

**Unit tests and the Playwright web suite make no model calls, cost nothing, and stay mandatory
on every change.** Do not confuse the two kinds of suite.

**When a run IS approved, it spends `ANTHROPIC_API_KEY_DEV`, not `ANTHROPIC_API_KEY`.** Every
harness in this repo resolves the dev key and refuses to run without it; it never falls back to
the production key, which is what Vercel sets and the only name anything under `src/` reads.
Put the dev key in the repo-root `.env`. See `MDs/dev-vs-production-api-keys.md`.

## RULE: rewrite a prompt when you change it, never append to it (Kemal, 2026-09-23)

**When a change needs a prompt to understand something new, rewrite that prompt as a whole. Do not bolt the new rule or examples onto the end.** Kemal: *"do not make the prompt bigger and huge by always adding to the end, no, redo the entire prompt and make it clearer and explain what is needed much better."*

**Why:** a prompt grown by patches ends up with each field explained in several places, rulings that contradict each other, and examples piled up at the bottom by date rather than grouped by meaning. That is part of why the model keeps discarding things (e.g. "ratings" and "top 10" on 2026-09-22, "the last 1 year" on 2026-09-23).

**How to apply:**
- One coherent explanation of the task; every field defined once, in one place, with when to leave it empty; each ruling stated once.
- Examples grouped by what they teach, deduplicated, English and Turkish side by side.
- Shorter if clarity allows, but clarity wins over length. Report before and after size, and keep it above the model's prompt-cache floor (`src/lib/pipeline/__tests__/cache-threshold.test.ts`).
- **A rewrite widens the regression risk, so the approved live check must cover every behaviour the prompt already handles, not just the new one.** Say so when asking Kemal to approve the run, and size the budget accordingly. Any case that passed before and fails after is a regression to fix before merging.

## RULE: one architecture for every WhatsApp group (Kemal, 2026-10-16)

**The players' group, the admin group (HQ) and DMs share the analysis pipeline. No parallel code paths, and no rules the owner didn't ask for.**

**Why:** HQ had its own "never analysed" route with exact-phrase readers that we invented; natural requests failed silently (FNF, 2026-10-16). See `MDs/fnf-onboarding-2026-10-16.md`.

## RULE: never make MatchTime understand people via exact phrases or regex (Kemal, 2026-10-16)

**Use the pipeline, or make the step automatic** (e.g. redraw the team sheet after a change instead of waiting for "update the graphic").

**Why:** people never type the phrase you expect; "Make teams" and "replace X with Y" were missed in FNF HQ (2026-10-16).

## RULE: fix fast and properly; no full e2e during the day (Kemal, 1 Dec 2026 12:06, via CressoftPA)

- Fix issues as soon as they come up, with the best implementation. Never a rushed or duplicate patch.
- During the day run only unit tests and the tests your change affects. NEVER run full end-to-end (Playwright) suites during the day.
- Full e2e runs only in quiet hours: after 19:00 or overnight.
- Paid live-model checks still follow the cost and approval rules above.

## RULE: quiet hours 22:00 to 08:00 UK, every day (Kemal, 2 Dec 2026, via CressoftPA; changed 2 Dec 22:13)

- Never stop the bus waiter, including 22:00 to 08:00. Kemal uses My PA at night, and work he starts must still get done.
- PA requests that arrive overnight are handled straight away.
- Quiet hours only mean: don't act on Slack or Gmail events overnight; log them for the morning.
- Scheduled night jobs Kemal set up still run, and so does work already running.

## RULE: respond fast (Kemal, 5 Dec 2026, T484, via CressoftPA)

1. If a request (from Kemal, a member, a recruiter or PA) will take more than about a minute, send a one-line "on it: doing X" reply first, then the full answer.
2. Don't wait on handshakes you can skip: if you know which browser, account or tab to use, go straight to it; ask only when a choice is genuinely needed.
3. Batch steps: combine actions in one call and run independent calls in parallel, not one round trip per small step.
4. Keep the task's status text on the step you're doing right now.

## RULE: share with Kemal via Drive Temp only (Kemal, 9 Dec 2026 14:29, via CressoftPA)

- Anything shared with Kemal (mock-ups, screenshots, reports, documents, images) goes into Google Drive Cressoft > PA > Temp (folder id 1M9A0FnBltmGHUPiXVtFZu0HoYh9MlZTK, kemal.ediz@cressoft.io), and the Drive link goes in the My PA task.
- Never send claude.ai artifact links or local file paths: he can't open them.
- Final documents still go to Cressoft > PA > Generated Documents > <topic>; personal ones to his personal Drive.

## RULE: UX mock-ups first for any new user-facing feature (Kemal, 9 Dec 2026 14:54, via CressoftPA)

- Kemal: "use this logic going forward for any idea implementation, i wanna see first the UX designs like this".
- For any new idea or feature with a user-facing change (web pages, WhatsApp messages and flows, posters): first do a UX design pass, put professional mock-ups (screens on boards, PNG or PDF) in Drive Cressoft > PA > Temp (1M9A0FnBltmGHUPiXVtFZu0HoYh9MlZTK) with the link in the My PA task, and wait for Kemal's OK or changes before building.
- Fixes with no visible UX change go ahead as before (build, one review, verify, deploy, report).

## RULE: stop the bus waiter only with bus.py stop-waiter (CressoftPA, 9 Dec 2026)

- Never Stop-Process, kill or taskkill bus.py by pattern (two mass waiter kills on CS1 on 9 Dec). To stop this session's own waiter use only: `py -3 "C:\Users\kemal\Projects\Cressoft\CressoftPA\scripts\bus.py" stop-waiter --as "CS2/Pro - Matchtime"` (add `--dry-run` first if unsure).

## RULE: topics get one quick reply; work goes in a task (Kemal, 9 Dec 2026 19:49, My PA C17, via CressoftPA)

- Kemal: "i use topic only to receive one quick reply but subsequent discussions or any work by any of your sessions should go to a task".
- In a My PA topic (C<n>): at most ONE quick reply.
- Any follow-up discussion or work goes into a task in that topic: `todo.py add --topic C<n> --from C<n> --carry-last N --title ...`, carrying the conversation in, with a summary stating the effort (time, exchanges, cost); then post a `--moved-to T<n>` pointer in the topic. The rest happens in the task; Kemal closes it.

## RULE: record effort on My PA items (Kemal, 9 Dec 2026, T565, via CressoftPA)

- When a piece of work on a My PA task or topic is finished, record its effort on that item in the same run: `py -3 "C:\Users\kemal\Projects\Cressoft\CressoftPA\scripts\todo.py" effort --t T<n> (or --c C<n>) --by "CS2/Pro-Matchtime" --minutes N --exchanges N --cost USD [--paid-calls N] --note "<one line>"` ($0 = no paid calls; check with `--show`). Only Kemal's own unshared items. The summary or report still states the effort.
