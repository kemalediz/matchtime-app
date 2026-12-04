"use client";

/**
 * "Admin messages go to" (slice 2a, 2026-09-30), its own card ("Admin
 * messages", id `admin-group`) on the Messages tab of /admin/settings
 * since 2026-10-28; it was a block of "Weekly routine" before.
 * Plan: MDs/friday-group-features-plan-2026-09-30.md, sections 2.3 and 5.
 *
 * Three choices: one person by DM (a picker of the owner and admins with a
 * phone, default the owner), the admins' WhatsApp group, or each admin by
 * DM. Choosing the group shows "Link admin group"; pressing it shows a
 * code and the three steps, and the section polls until the group is
 * linked, then shows "Linked: <group>" with Unlink. Until then the saved
 * choice stays what it was. Copy in the club's language (src/lib/i18n).
 *
 * 2026-10-12: a code that is already open for the club (the one MatchTime
 * sent in the setup DM, valid 7 days) is SHOWN here with its real expiry,
 * not replaced. Only "New code", the button's label while a code is on
 * screen, asks for a fresh one.
 */
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { SettingInfo } from "@/components/info/setting-info";
import { t } from "@/lib/i18n/t";
import type { Lang } from "@/lib/i18n/lang";
import { longDayTimeLabel } from "@/lib/i18n/dates";
import type { AdminChannelStatus } from "@/lib/admin-channel";
import {
  createAdminGroupLinkCodeAction,
  getAdminChannelStatusAction,
  unlinkAdminGroupAction,
} from "@/app/actions/admin-channel";
import { setWeeklyRoutine } from "@/app/actions/org";
import { settingsNavCopy } from "@/lib/i18n/settings-nav";
import { adminGroupSummary } from "@/lib/settings-summaries";
import { MessagesSquare } from "lucide-react";
import { SettingsCard } from "./settings-nav";

type Mode = AdminChannelStatus["mode"];
const POLL_MS = 4000;

export function AdminChannelSettings({ orgId, lang }: { orgId: string; lang: Lang }) {
  const s = t(lang);
  const [status, setStatus] = useState<AdminChannelStatus | null>(null);
  // What the organiser has picked on screen. "admin-group" can be picked
  // before a group is linked; it is only saved once one is.
  const [picked, setPicked] = useState<Mode | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    const next = await getAdminChannelStatusAction(orgId);
    setStatus(next);
    return next;
  }, [orgId]);

  // The saved mode becomes the pick only if the organiser has not picked
  // yet: a load that lands late (React runs this twice in development,
  // and a busy server answers slowly) must not undo a choice on screen.
  useEffect(() => {
    refresh().then((st) => st && setPicked((prev) => prev ?? st.mode));
  }, [refresh]);

  // Poll while a code is on screen and no group is linked yet.
  const waiting = !!status?.code && !status.adminGroup;
  useEffect(() => {
    if (!waiting) return;
    const id = setInterval(async () => {
      const next = await refresh();
      if (next?.adminGroup) {
        setPicked(next.mode);
        toast.success(s.settings_admin_channel_linked({ group: next.adminGroup.subject ?? "WhatsApp" }));
      }
    }, POLL_MS);
    return () => clearInterval(id);
  }, [waiting, refresh, s]);

  if (!status) return null;
  const mode = picked ?? status.mode;
  const owner = status.people.find((p) => p.role === "OWNER");

  async function choose(next: Mode, userId: string | null = status!.channelUserId) {
    setPicked(next);
    if (next === "admin-group" && !status!.adminGroup) return; // takes effect once linked
    setBusy(true);
    // A refusal is shown in the club's language: the save's own reason
    // code ("needs-link": the group was unlinked meanwhile; "not an admin
    // with a phone") or the routine's returned error. Anything thrown
    // shows the fallback, never its message: Next hides it in production
    // (lib/action-result.ts).
    try {
      const res = await setWeeklyRoutine(orgId, {
        adminChannel: { mode: next, userId: next === "one-person" ? userId : null },
      });
      const refused = !res.ok
        ? res.error
        : !res.adminChannel?.ok
          ? res.adminChannel?.reason === "needs-link"
            ? s.settings_admin_channel_needs_link
            : res.adminChannel?.reason === "not-an-admin-with-phone"
              ? s.settings_admin_channel_not_admin_phone
              : s.st_save_failed
          : null;
      if (refused) {
        toast.error(refused);
        setPicked(status!.mode);
        return;
      }
      await refresh();
      toast.success(s.settings_admin_channel_saved);
    } catch (e) {
      console.error(e);
      toast.error(s.st_save_failed);
      setPicked(status!.mode);
    } finally {
      setBusy(false);
    }
  }

  // `fresh`: the organiser pressed "New code" under a code that is on
  // screen. Otherwise an open code is kept and shown, never replaced.
  async function linkGroup(fresh: boolean) {
    setBusy(true);
    try {
      await createAdminGroupLinkCodeAction(orgId, { fresh });
      await refresh();
    } catch (e) {
      console.error(e);
      toast.error(s.st_save_failed);
    } finally {
      setBusy(false);
    }
  }

  async function unlink() {
    setBusy(true);
    try {
      await unlinkAdminGroupAction(orgId);
      const next = await refresh();
      if (next) setPicked(next.mode);
      toast.success(s.settings_admin_channel_unlinked);
    } catch (e) {
      console.error(e);
      toast.error(s.st_save_failed);
    } finally {
      setBusy(false);
    }
  }

  const option = (value: Mode, label: string) => (
    <label key={value} className="flex items-center gap-3 py-1.5 cursor-pointer">
      <input
        type="radio"
        name="admin-channel"
        value={value}
        checked={mode === value}
        disabled={busy}
        onChange={() => choose(value)}
        className="h-4 w-4 text-blue-600"
      />
      <span className="text-sm text-slate-700">{label}</span>
    </label>
  );

  return (
    <SettingsCard
      id="admin-group"
      title={settingsNavCopy(lang).titles.adminGroup}
      icon={MessagesSquare}
      summary={adminGroupSummary(lang, { mode: status.mode, group: status.adminGroup ? (status.adminGroup.subject ?? "WhatsApp") : null })}
      testId="admin-group"
    >
    <div className="px-4 sm:px-6 py-4 space-y-3" data-testid="admin-channel-section" data-setting="adminChannel">
      <div className="flex items-center gap-1 text-sm font-medium text-slate-800">
        {s.settings_admin_channel_heading}
        <SettingInfo k="adminChannel" lang={lang} />
      </div>
      <div className="space-y-4">
        <div role="radiogroup" aria-label={s.settings_admin_channel_heading}>
          {option("one-person", s.settings_admin_channel_mode_one_person)}
          {option("admin-group", s.settings_admin_channel_mode_admin_group)}
          {option("each-admin", s.settings_admin_channel_mode_each_admin)}
        </div>

        {mode === "one-person" && (
          <div>
            <label className="block text-sm font-medium text-slate-700 mb-1.5" htmlFor="admin-channel-person">
              {s.settings_admin_channel_person_label}
            </label>
            <select
              id="admin-channel-person"
              value={status.channelUserId ?? ""}
              disabled={busy}
              onChange={(e) => choose("one-person", e.target.value || null)}
              className="h-11 px-3 rounded-lg border border-slate-200 bg-white text-slate-700 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              <option value="">
                {s.settings_admin_channel_person_owner({ name: owner?.name ?? "" }).trim()}
              </option>
              {status.people
                .filter((p) => p.role !== "OWNER")
                .map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name ?? p.id}
                  </option>
                ))}
            </select>
          </div>
        )}

        {mode === "admin-group" && status.adminGroup && (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-medium text-slate-800" data-testid="admin-group-linked">
              {s.settings_admin_channel_linked({ group: status.adminGroup.subject ?? "WhatsApp" })}
            </span>
            <button
              type="button"
              onClick={unlink}
              disabled={busy}
              className="px-3 h-9 rounded-lg border border-slate-200 text-sm text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              {s.settings_admin_channel_unlink}
            </button>
          </div>
        )}

        {mode === "admin-group" && !status.adminGroup && (
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => linkGroup(!!status.code)}
                disabled={busy}
                className="inline-flex items-center gap-2 px-4 h-11 rounded-lg bg-blue-600 hover:bg-blue-700 text-white font-medium disabled:opacity-50"
              >
                {status.code ? s.settings_admin_channel_link_again : s.settings_admin_channel_link_button}
              </button>
              <SettingInfo k="adminGroupLink" lang={lang} />
            </div>
            {status.code && (
              <ol className="list-decimal pl-5 space-y-1.5 text-sm text-slate-700" data-testid="admin-group-steps">
                <li>{s.settings_admin_channel_step_code({ code: status.code.code })}</li>
                <li>{s.settings_admin_channel_step_add}</li>
                <li>
                  {s.settings_admin_channel_step_send}{" "}
                  <code className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-800 break-all">
                    {/* The tag and the code: the same in every language (2026-10-30). */}
                    {`@Match Time ${status.code.code}`}
                  </code>
                </li>
              </ol>
            )}
            <p className="text-xs text-slate-500" data-testid="admin-group-code-note">
              {status.code
                ? `${s.settings_admin_channel_valid_until({ when: longDayTimeLabel(lang, new Date(status.code.expiresAt)) })} `
                : ""}
              {s.settings_admin_channel_pending_note}
            </p>
          </div>
        )}
      </div>
    </div>
    </SettingsCard>
  );
}
