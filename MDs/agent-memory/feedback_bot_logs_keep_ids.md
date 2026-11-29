---
name: feedback-bot-logs-keep-ids
description: "Bot logs keep phone numbers, JIDs and WhatsApp names unmasked; only message text, media/session keys and invite links stay out"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-10-15T17:09:40.015Z
---

Kemal, 2026-10-15: do NOT mask phone numbers, JIDs/LIDs or WhatsApp display names in the MatchTime bot's logs. "I didn't like the idea of masking usernames and phone numbers while testing a new group, you are limiting our abilities."

This supersedes the older standing rule "logs must never contain message text, names, media keys, URLs or hashes" for NAMES and PHONE NUMBERS only.

**Why:** masking made debugging a new club's group join (FNF self-join) harder; he wants full ids to trace who did what.

**How to apply:** still keep OUT of logs: message text, media keys, encryption/session key dumps (libsignal filter stays), group invite codes and links. Don't brief agents to mask ids. My interpretation: this is about our own ops logs (Pi bot.log, server logs), not anything shown to customers.
