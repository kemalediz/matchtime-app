/**
 * Prefix every console line with an ISO timestamp (8 Dec 2026).
 *
 * The Pi's `bot.log` and `bot.err.log` had no times at all, so the
 * 17:12 to 17:21 UTC incident could only be placed by the auth folder's
 * file times. Installed once, first thing in `main()`, before the
 * libsignal filter (which then wraps this, and still sees the original
 * text). A string first argument keeps its printf-style format: the stamp
 * is joined onto it, so `console.log("%s joined", name)` still works.
 * Lines written straight to process.stdout (Baileys' pino logger, the QR)
 * are not touched; pino stamps its own.
 */
const INSTALLED = Symbol.for("matchtime.logTimestamps");
const METHODS = ["log", "info", "warn", "error", "debug"] as const;

export function installLogTimestamps(target: Console = console, now: () => Date = () => new Date()): void {
  const marked = target as Console & { [INSTALLED]?: true };
  if (marked[INSTALLED]) return;
  for (const m of METHODS) {
    const orig = target[m] as (...a: unknown[]) => void;
    if (typeof orig !== "function") continue;
    target[m] = ((...args: unknown[]) => {
      let stamp: string;
      try {
        stamp = now().toISOString();
      } catch {
        stamp = "????-??-??T??:??:??.???Z";
      }
      if (typeof args[0] === "string") orig.call(target, `${stamp} ${args[0]}`, ...args.slice(1));
      else orig.call(target, stamp, ...args);
    }) as Console[typeof m];
  }
  marked[INSTALLED] = true;
}
