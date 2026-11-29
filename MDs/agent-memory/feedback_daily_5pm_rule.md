---
name: feedback-daily-5pm-rule
description: "One daily 17:00 update rule for every club (weekly and monthly): post while places are open or bench < 3; full squad with 3+ on the bench stops it (Kemal 2026-11-04)"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-11-04T17:54:51.416Z
---

Kemal, 2026-11-04: the daily 5pm players' group update follows one rule for all clubs. It goes out while places are open; with a full squad it continues (listing the bench and asking for bench cover) only while the bench has fewer than 3; full squad plus 3 or more on the bench stops it ("too much noise, for all clubs"). Monthly clubs (the Vets) get it too, as the month's list, not a second weekly-shaped list.

**Why:** the Vets got no daily update at all (monthly slice 5, 2026-10-06, decided during the build without asking him), while weekly clubs kept posting even with a big bench.

**How to apply:** one pure "is the daily update due" function for every path; this partly reverses the 2026-09-17 "2b SQUAD FULL" decision (bench ask stays). Before saying why a club didn't get a post, check the code path; build-time decisions not in a plan must be raised with Kemal, not silently merged. Related: [[project-monthly-squad]], [[feedback-bench-word]].
