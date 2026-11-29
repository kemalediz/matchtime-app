---
name: project-friend-link
description: "Friend link LIVE 2026-10-31 (PR #488) for every club: a player's 'my friend is in' gets ✉️ + DM link; friend joins only via /play/f form + WhatsApp code, then pool member + booked"
metadata:
  type: project
---

Kemal, 2026-10-31. A player (not organiser, D1) saying a friend is coming gets ✉️ (not a tick: "link sent") and a DM with a signed /play/f/<token> link for that match. Nobody holds a place until the friend signs up and sends the code; then active pool member + booked (bench if full), group post "Ali Y. (Shane's friend) is in", DM to friend. Pays as any guest (monthly PAYG). Link expires at kick-off. Organiser removal DMs him (stays in pool). Friend can pull out by DM or page button. Applies to EVERY club, no setting. Migration 20261101090000_friend_link applied to prod before deploy.

**Why:** never lose a friend's number; attendance news is for the whole group.

**How to apply:** open questions at launch: removed members can return as guests via pool offers or friend links (leftAt can't tell left vs removed); team-sheet slot not inherited by a later-booked friend; referral credit only if inviter has a pool profile. Related: [[project-hq-quiet-unless-tagged]].
