---
name: feedback-always-consider-languages
description: "Every change that adds or edits anything MatchTime says must be done in all supported languages, not English first and Turkish later"
metadata:
  node_type: memory
  type: feedback
  originSessionId: 53efc5e1-1f7c-48ce-a74b-cc3c6361bf47
  modified: 2026-09-17T21:15:26.487Z
---

**Kemal, 2026-09-17:** *"when you are doing these things, always consider other languages as well."*

**Why:** MatchTime went multi-language on 2026-09-16/17 (see [[project_multi_language_turkish]]). English-only copy added after that point is a regression for the Turkish club and has to be redone.

**How to apply:** any brief that adds, edits or moves user-facing text must say so explicitly. Concretely:
- new strings go through `src/lib/i18n/strings.en.ts` and `strings.tr.ts`, never inline in a composer;
- the Turkish is written to `strings.tr.ts`'s header conventions ("sen" in DMs, plural imperatives in the group, no dashes, no time-of-day greeting, WhatsApp single-asterisk bold) and to the voice of the Turkish Kemal already approved;
- the English golden `src/lib/i18n/__tests__/__snapshots__/copy.en.snap` may gain cases but no existing English case may change without a deliberate, listed reason;
- inbound wording (commands players type, yes/no words) needs the same treatment: prefer giving the model the language over adding word lists;
- report the rendered text in BOTH languages so Kemal can sanity-check.

This applies to scheduled posts, DMs, replies, onboarding, help text and error copy alike.
