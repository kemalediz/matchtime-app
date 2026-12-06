/**
 * Ack WhatsApp's `<status>` stanzas, which Baileys 7.0.0-rc14 never does.
 *
 * ── The incident ────────────────────────────────────────────────────
 * From 2026-12-04 22:17 to 2026-12-06 03:28 the Pi bot exited 30 times,
 * each process living 50:03 to 50:06. Every exit was WhatsApp closing the
 * stream with `<stream:error><ack class="status" type="media" id=.../>`,
 * naming one of only three stanza ids, again and again across processes:
 * WhatsApp re-delivers an unacked `<status>` on every connect and cuts the
 * stream 50 minutes after open while the ack is still missing.
 *
 * rc14 registers `CB:message`, `CB:call`, `CB:receipt` and
 * `CB:notification` (Socket/messages-recv.js), but nothing for `status`,
 * so nobody acks it. Upstream fixed this in 7.0.1 (WhiskeySockets/Baileys
 * PR #2958, issue #2858) with a `CB:status` handler of its own.
 *
 * ── What this does, and only this ───────────────────────────────────
 * Sends the ack. `sendMessageAck(node)` builds it with `buildAckStanza`,
 * whose `class` is the node's tag, so the ack is exactly the
 * `class="status" type=... id=...` WhatsApp asked for. Statuses (stories)
 * are not routed into the bot: nothing here reads their content.
 *
 * Remove this on the Baileys upgrade that handles `CB:status` itself;
 * `status-ack.test.ts` pins rc14 so the upgrade fails a test first.
 */

import type { BinaryNode } from "baileys";

/** Baileys emits `CB:<tag>` for every binary frame (socket.js, onMessageReceived). */
export const STATUS_STANZA_EVENT = "CB:status";

/** The two parts of a Baileys socket this touches. */
export interface StatusAckSocket {
  ws: { on(event: string, listener: (node: BinaryNode) => void): unknown };
  sendMessageAck(node: BinaryNode): Promise<void>;
}

function isStatusNode(node: unknown): boolean {
  return (
    !!node &&
    typeof node === "object" &&
    (node as { tag?: unknown }).tag === "status" &&
    typeof (node as { attrs?: unknown }).attrs === "object"
  );
}

function errorText(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Register the ack on one socket. Call once per socket, straight after
 * `makeWASocket`. Never throws out of the frame handler; a failed ack is
 * logged once per socket, since one failure is usually the socket closing
 * and the next connect re-delivers the stanza anyway.
 */
export function installStatusAck(
  sock: StatusAckSocket,
  opts: { error?(line: string): void } = {},
): void {
  const error = opts.error ?? ((l: string) => console.error(l));
  let failureLogged = false;
  const onFailure = (err: unknown) => {
    if (failureLogged) return;
    failureLogged = true;
    error(
      `[baileys][status-ack] could not ack a <status> stanza (${errorText(err)}). WhatsApp ` +
        "re-sends it on the next connect; if it stays unacked the server closes the stream after " +
        "50 minutes. Logged once per socket.",
    );
  };
  sock.ws.on(STATUS_STANZA_EVENT, (node: BinaryNode) => {
    if (!isStatusNode(node)) return;
    try {
      void Promise.resolve(sock.sendMessageAck(node)).catch(onFailure);
    } catch (err) {
      onFailure(err);
    }
  });
}
