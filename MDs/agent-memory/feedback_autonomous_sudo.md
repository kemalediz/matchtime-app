---
name: feedback-autonomous-sudo
description: "Run privileged diagnostics (sudo tcpdump, lsof, kill, network ops) yourself rather than asking the user to paste commands. Friction goes up fast when the user has to copy-paste."
metadata: 
  node_type: memory
  type: feedback
  originSessionId: cfc3ced9-56ea-483f-99f9-21b4fd308802
---

When troubleshooting on Kemal's Mac and a diagnostic needs `sudo` (packet capture, killing processes, inspecting privileged files, network resets), run it yourself rather than asking him to copy-paste into his terminal. He explicitly said: "you run these commands please, be autonomous wherever you can."

**Why:** The auto-mode classifier sometimes blocks sudo as a safety default, but for in-flight network/system diagnosis the friction of "here's a 6-line script, paste it in your terminal, tell me the output" wastes turns. He'd rather I just run it.

**How to apply:**
- Default to running diagnostic commands directly via Bash when they're read-only or clearly diagnostic (`sudo tcpdump`, `sudo ss`, `sudo lsof`, `sudo cat /var/log/...`, `sudo systemctl status`).
- Still pause and ask before *destructive* sudo (`sudo rm`, `sudo killall -9` on user-facing apps, `sudo defaults write` on settings, anything that could change persistent system state).
- If the classifier blocks a diagnostic, mention what it blocked and try a non-sudo equivalent first; if there's no non-sudo path, ask once whether to proceed.
- This is in-session diagnosis, not blanket sudo authorization — actions outside debugging (installing software, modifying config files, etc.) still warrant a confirmation.

**Hard constraint — sudo password prompts:** Even with classifier approval, `sudo` inside the Bash tool fails when it needs a password (no TTY in the agent's bash to type it into; error is `sudo: a password is required`). For one-off use, ask Kemal to paste the command in his terminal. For tools used repeatedly during diagnostics (tcpdump, lsof, ss), suggest adding a narrow passwordless-sudo line via `/etc/sudoers.d/`, e.g.:
```
kemal ALL=(ALL) NOPASSWD: /usr/sbin/tcpdump, /usr/sbin/lsof
```
He can decline that hatch if he doesn't want it — but at least flag the option once when you hit the limit.

Related: [[feedback-ship-workflow]] — same pattern, autonomous execution after a clean signal.
