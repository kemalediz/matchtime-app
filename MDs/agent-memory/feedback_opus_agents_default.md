---
name: feedback-opus-agents-default
description: "Every subagent runs on Opus 5 (model: opus); Fable 5.1 only when Kemal explicitly asks in that conversation, never chosen for 'hard' tasks and never carried over from an earlier ask"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-11-03T11:57:27.199Z
---

**Kemal, 2026-09-17:** *"don't use fable 5.1 agents unless i ask you to do so. Always default to Opus 5 agents."* Written as the rule in `/Users/kemal/Projects/Cressoft/CLAUDE.md` ("Which model each subagent gets", 2026-09-17), which supersedes the 2026-09-16 "Fable for complex work" wording.

**Why:** on 2026-09-16/17 several agents were launched on Fable on the main session's own judgement ("complex task"), after Kemal had asked for Fable once for a single investigation. Two of them hit the API session limit mid-task. He wants Opus unless he says otherwise.

**Effort (Kemal, 2026-11-03):** *"as Matchtime is getting intense i want you to switch the opus agents to "high" effort, going forward"*. Pass `effort: "high"` on every Opus Agent call (Sonnet read-only agents unchanged). He also set the main session to high effort.

**How to apply:** pass `model: "opus"` and `effort: "high"` on every Agent call. A past "use a Fable agent for X" is permission for X only. If a Fable agent is already running when this matters, stop it and relaunch the same brief on Opus (done 2026-09-17 for the Turkish team-commands task). Start work agents as a named type (`general-purpose`), never `fork`, so the model you pass is the model it runs on.
