---
name: project-first-game-free
description: "Sutton FC newcomers' first game is free, permanently (Kemal 2026-11-12); Kemal waives it by hand on the collect page"
metadata:
  node_type: memory
  type: project
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-11-12T18:04:56.704Z
---

Kemal, 2026-11-12: a newcomer's first Sutton FC Tuesday game is free. Started as a 2 to 3 week test, made PERMANENT the same evening (~18:25, via CressoftPA). One free game per phone number.

**How it works today:** no code. Kemal, as collector, uses "Mark free" on /collect/<matchId> (or "@Match Time <name> is free this week" in an admin group), via `src/lib/fee-waiver.ts`. Making it automatic is a code change (money logic) that needs its own go.

**How to apply:**
- Sutton only. Never imply other clubs' games are free; other organisers would have to opt in with their own money.
- Posts and the A6 leaflet carry it (leaflet: on the Sutton example card, no dates).
- The sign-up measure is before (10 to 11 Nov) vs after (from 12 Nov). The funnel only counts real people since PR #598 (2026-11-12).

Related: [[feedback-no-phone-in-posts]], [[feedback-no-pricing-in-hero]].
