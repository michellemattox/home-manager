import React, { useState, useCallback, useEffect, useRef } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  Modal,
  Switch,
  TextInput,
} from "react-native";
import * as Clipboard from "expo-clipboard";
import { useRouter } from "expo-router";
import { showAlert, showConfirm } from "@/lib/alert";
import { SafeAreaView } from "react-native-safe-area-context";
import { useHouseholdStore } from "@/stores/householdStore";
import { useAuthStore } from "@/stores/authStore";
import { useNotificationStore } from "@/stores/notificationStore";
import {
  useHouseholdInvites,
  useSendInvite,
  useResendInvite,
  useDeleteInvite,
  useDeleteMember,
  useUpdateMemberRole,
  useUpdateMemberBirthday,
} from "@/hooks/useHousehold";
import { supabase } from "@/lib/supabase";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Button } from "@/components/ui/Button";
import { MemberAvatar } from "@/components/ui/MemberAvatar";
import type { MemberRole } from "@/types/app.types";

const ROLES: { label: string; value: "admin" | "editor" | "viewer" }[] = [
  { label: "Admin", value: "admin" },
  { label: "Editor", value: "editor" },
  { label: "Viewer", value: "viewer" },
];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// "2000-11-22" → "Nov 22"
function formatBirthday(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const [, m, d] = iso.split("-").map(Number);
  if (!m || !d) return null;
  return `${MONTHS[m - 1]} ${d}`;
}

// "11/22" → "2000-11-22" (year is a placeholder; 2000 is a leap year so 2/29 works)
function parseBirthday(text: string): string | null {
  const match = text.trim().match(/^(\d{1,2})\/(\d{1,2})$/);
  if (!match) return null;
  const m = Number(match[1]);
  const d = Number(match[2]);
  const daysIn = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  if (m < 1 || m > 12 || d < 1 || d > daysIn[m - 1]) return null;
  return `2000-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

const roleBadgeVariant = (role: string) => {
  if (role === "admin") return "info" as const;
  if (role === "editor") return "warning" as const;
  return "default" as const;
};

export default function SettingsScreen() {
  const router = useRouter();
  const { household, members } = useHouseholdStore();
  const { user } = useAuthStore();
  const currentMember = members.find((m) => m.user_id === user?.id);
  const isAdmin = true; // any member can manage others in a household

  const {
    notificationsEnabled, setNotificationsEnabled,
    overdueEnabled, setOverdueEnabled,
    dueSoonEnabled, setDueSoonEnabled,
    reminderHour, setReminderHour,
    reminderFrequency, setReminderFrequency,
    notifyMemberIds, setNotifyMemberIds,
  } = useNotificationStore();

  const isAllMembers = notifyMemberIds.includes("all") || notifyMemberIds.length === 0;
  const [multiSelect, setMultiSelect] = useState(
    // Auto-detect: if more than one selection (or "all" + individuals), start in multi-select mode
    notifyMemberIds.length > 1 || (notifyMemberIds.includes("all") && notifyMemberIds.length > 1)
  );

  // Track whether prefs have been loaded from DB (prevents overwriting DB with stale defaults)
  const prefsLoadedRef = useRef(false);
  const syncTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [savedIndicator, setSavedIndicator] = useState(false);

  // On mount: load prefs from DB and hydrate local state.
  // If no row exists yet, create one with defaults so the digest cron can find it.
  useEffect(() => {
    if (!currentMember || !household) return;
    (async () => {
      const { data, error } = await supabase
        .from("notification_preferences" as any)
        .select("notifications_enabled, overdue_enabled, due_soon_enabled, reminder_hour, reminder_frequency, notify_member_ids")
        .eq("member_id", currentMember.id)
        .maybeSingle();
      if (!error && data) {
        if (typeof (data as any).notifications_enabled === "boolean") setNotificationsEnabled((data as any).notifications_enabled);
        setOverdueEnabled((data as any).overdue_enabled);
        setDueSoonEnabled((data as any).due_soon_enabled);
        setReminderHour((data as any).reminder_hour);
        setReminderFrequency((data as any).reminder_frequency);
        const ids = (data as any).notify_member_ids;
        if (Array.isArray(ids) && ids.length > 0) setNotifyMemberIds(ids);
      } else if (!error && !data) {
        // No prefs row yet — create one with current defaults so the digest cron works
        await supabase.from("notification_preferences" as any).upsert({
          member_id: currentMember.id,
          household_id: household.id,
          notifications_enabled: notificationsEnabled,
          overdue_enabled: overdueEnabled,
          due_soon_enabled: dueSoonEnabled,
          reminder_hour: reminderHour,
          reminder_frequency: reminderFrequency,
          notify_member_ids: notifyMemberIds,
          updated_at: new Date().toISOString(),
        }, { onConflict: "member_id" });
      }
      prefsLoadedRef.current = true;
    })();
  }, [currentMember?.id]);

  // Auto-save to DB whenever prefs change (1s debounce, only after initial load)
  useEffect(() => {
    if (!currentMember || !household || !prefsLoadedRef.current) return;
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(async () => {
      const { error } = await supabase.from("notification_preferences" as any).upsert({
        member_id: currentMember.id,
        household_id: household.id,
        notifications_enabled: notificationsEnabled,
        overdue_enabled: overdueEnabled,
        due_soon_enabled: dueSoonEnabled,
        reminder_hour: reminderHour,
        reminder_frequency: reminderFrequency,
        notify_member_ids: notifyMemberIds,
        updated_at: new Date().toISOString(),
      }, { onConflict: "member_id" });
      if (error) {
        showAlert("Save Error", `Could not save notification preferences: ${error.message}`);
      } else {
        setSavedIndicator(true);
        setTimeout(() => setSavedIndicator(false), 2000);
      }
    }, 1000);
    return () => { if (syncTimerRef.current) clearTimeout(syncTimerRef.current); };
  }, [notificationsEnabled, overdueEnabled, dueSoonEnabled, reminderHour, reminderFrequency, notifyMemberIds, currentMember?.id, household?.id]);

  const [testReminderLoading, setTestReminderLoading] = useState(false);
  const handleTestReminder = useCallback(async () => {
    setTestReminderLoading(true);
    try {
      const res = await fetch(
        "https://sjtlmvcxcffftsdleftf.supabase.co/functions/v1/send-reminders",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ testEmail: user?.email ?? "" }),
        }
      );
      const json = await res.json();
      if (!res.ok) throw new Error(json?.error ?? `Error ${res.status}`);
      showAlert("Test Sent", `A test reminder email was sent to ${user?.email ?? "your email"}.`);
    } catch (err: any) {
      showAlert("Error", err?.message ?? "Failed to send test reminder.");
    } finally {
      setTestReminderLoading(false);
    }
  }, []);

  const toggleMember = (id: string) => {
    if (multiSelect) {
      // Multi-select: toggle each chip independently, "all" and individuals can coexist
      const has = notifyMemberIds.includes(id);
      const next = has
        ? notifyMemberIds.filter((x) => x !== id)
        : [...notifyMemberIds, id];
      setNotifyMemberIds(next.length === 0 ? ["all"] : next);
    } else {
      // Single-select: picking one deselects others
      if (id === "all") {
        setNotifyMemberIds(["all"]);
      } else {
        setNotifyMemberIds([id]);
      }
    }
  };

  const { data: invites = [] } = useHouseholdInvites(household?.id);
  const sendInvite = useSendInvite();
  const resendInvite = useResendInvite();
  const deleteInvite = useDeleteInvite();
  const deleteMember = useDeleteMember();
  const updateMemberRole = useUpdateMemberRole();
  const updateMemberBirthday = useUpdateMemberBirthday();
  const setMembers = useHouseholdStore((s) => s.setMembers);
  const [birthdayEdit, setBirthdayEdit] = useState<{ id: string; name: string; text: string } | null>(null);

  const handleSaveBirthday = async (clear = false) => {
    if (!birthdayEdit || !household) return;
    const birthday = clear ? null : parseBirthday(birthdayEdit.text);
    if (!clear && !birthday) {
      showAlert("Invalid date", "Enter the birthday as MM/DD, e.g. 11/22.");
      return;
    }
    try {
      await updateMemberBirthday.mutateAsync({ id: birthdayEdit.id, householdId: household.id, birthday });
      setMembers(members.map((m) => (m.id === birthdayEdit.id ? { ...m, birthday } : m)));
      setBirthdayEdit(null);
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  // Invite modal
  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteName, setInviteName] = useState("");
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"admin" | "editor" | "viewer">("editor");

  const handleSendInvite = async () => {
    if (!household || !currentMember || !inviteEmail.trim() || !inviteName.trim()) return;
    try {
      const result = await sendInvite.mutateAsync({
        householdId: household.id,
        email: inviteEmail.trim().toLowerCase(),
        name: inviteName.trim(),
        role: inviteRole,
        invitedBy: currentMember.id,
      });
      setShowInviteModal(false);
      setInviteName("");
      setInviteEmail("");
      setInviteRole("editor");
      if ((result as any).existingUser) {
        const token = (result as any).invite?.token ?? "";
        await Clipboard.setStringAsync(token);
        showAlert(
          "Invite code copied!",
          `${inviteName} already has an account — no email was sent.\n\nThe invite code has been copied to your clipboard. Paste it into a text or email to send manually.\n\nThey open the app → "Join a Household" → enter the code.`
        );
      } else if ((result as any).emailSent) {
        showAlert("Invite sent", `${inviteName} will receive an email to join.`);
      } else {
        const errDetail = (result as any).fnErrorMessage
          ? `\n\nError from email service:\n"${(result as any).fnErrorMessage}"`
          : "";
        showAlert(
          "Invite saved — email not sent",
          `The invite record was created for ${inviteName} but the email could not be delivered.${errDetail}\n\nCheck the Edge Function logs in your Supabase dashboard → Edge Functions → invite-member → Logs.`
        );
      }
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleResendInvite = async (inv: { email: string; name: string; token: string }) => {
    if (!household) return;
    try {
      const result = await resendInvite.mutateAsync({ ...inv, householdId: household.id });
      if ((result as any)?.existingUser) {
        await Clipboard.setStringAsync(inv.token);
        showAlert(
          "Invite code copied!",
          `${inv.name} already has an account — no email was sent.\n\nThe invite code has been copied to your clipboard. Paste it into a text or email to send manually.\n\nThey open the app → "Join a Household" → enter the code.`
        );
      } else {
        showAlert("Sent", `Invite re-sent to ${inv.email}`);
      }
    } catch (e: any) {
      showAlert("Error", e.message ?? "Could not send email.");
    }
  };

  const handleDeleteInvite = (id: string, email: string) => {
    if (!household) return;
    showConfirm(
      "Cancel invite?",
      `Remove pending invite for ${email}?`,
      () => deleteInvite.mutate({ id, householdId: household.id }),
      true
    );
  };

  const handleDeleteMember = (id: string, name: string) => {
    if (!household) return;
    showConfirm(
      "Remove member?",
      `Remove ${name} from this household?`,
      async () => {
        try {
          await deleteMember.mutateAsync({ id, householdId: household.id });
        } catch (e: any) {
          showAlert("Error", e.message || "Failed to remove member. Ensure migration 016 has been run in Supabase.");
        }
      },
      true
    );
  };

  const handleRoleChange = (id: string, role: MemberRole) => {
    if (!household) return;
    updateMemberRole.mutate({ id, householdId: household.id, role });
  };

  const handleSignOut = async () => {
    showConfirm(
      "Sign out?",
      "You'll need to sign in again.",
      () => supabase.auth.signOut(),
      true
    );
  };

  return (
    <SafeAreaView className="flex-1 bg-gray-50" edges={["top"]}>
      <View className="px-4 py-3">
        <Text className="text-2xl font-bold text-gray-900">Settings</Text>
      </View>

      <ScrollView contentContainerClassName="px-4 pb-8">
        {/* Home */}
        <Text className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
          Home
        </Text>
        <Card className="mb-6">
          <TouchableOpacity
            onPress={() => router.push("/(app)/settings/packing-templates")}
            className="flex-row items-center"
          >
            <Text className="text-2xl mr-3">🧳</Text>
            <View className="flex-1">
              <Text className="text-sm font-semibold text-gray-900">Packing List Templates</Text>
              <Text className="text-xs text-gray-400 mt-0.5">
                Reusable lists you can apply to Activities
              </Text>
            </View>
            <Text className="text-gray-300 text-lg">›</Text>
          </TouchableOpacity>
        </Card>

        {/* Household */}
        <Text className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
          Household
        </Text>
        <Card className="mb-6">
          <Text className="text-lg font-semibold text-gray-900 mb-1">
            {household?.name ?? "My Household"}
          </Text>
          {household?.zip_code && (
            <Text className="text-sm text-gray-400 mb-4">ZIP: {household.zip_code}</Text>
          )}

          {/* Members */}
          <Text className="text-sm font-semibold text-gray-700 mb-3">
            Members ({members.length})
          </Text>
          {members.map((m) => {
            const isMe = m.user_id === user?.id;
            return (
              <View key={m.id} className="flex-row items-center mb-3">
                <MemberAvatar member={m} size="md" />
                <View className="ml-3 flex-1">
                  <Text className="font-medium text-gray-900">
                    {m.display_name}{isMe ? " (You)" : ""}
                  </Text>
                  <Text className="text-xs text-gray-400">{m.role}</Text>
                  <TouchableOpacity
                    onPress={() => {
                      const b = m.birthday ? m.birthday.split("-") : null;
                      setBirthdayEdit({
                        id: m.id,
                        name: m.display_name,
                        text: b ? `${Number(b[1])}/${Number(b[2])}` : "",
                      });
                    }}
                    className="self-start mt-0.5"
                  >
                    <Text className="text-xs text-blue-600">
                      🎂 {formatBirthday(m.birthday) ?? "Add birthday"}
                    </Text>
                  </TouchableOpacity>
                </View>
                {isAdmin && !isMe ? (
                  <View className="flex-row items-center gap-2">
                    {/* Role picker */}
                    <TouchableOpacity
                      onPress={() => {
                        const roles: MemberRole[] = ["admin", "editor", "viewer", "member"];
                        const next = roles[(roles.indexOf(m.role) + 1) % roles.length];
                        handleRoleChange(m.id, next);
                      }}
                    >
                      <Badge
                        label={m.role.charAt(0).toUpperCase() + m.role.slice(1)}
                        variant={roleBadgeVariant(m.role)}
                        size="sm"
                      />
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleDeleteMember(m.id, m.display_name)}
                      className="ml-1 px-2 py-1"
                    >
                      <Text className="text-red-400 text-xs font-medium">Remove</Text>
                    </TouchableOpacity>
                  </View>
                ) : (
                  <Badge
                    label={m.role.charAt(0).toUpperCase() + m.role.slice(1)}
                    variant={roleBadgeVariant(m.role)}
                    size="sm"
                  />
                )}
              </View>
            );
          })}

          {/* Pending Invites */}
          {invites.length > 0 && (
            <>
              <Text className="text-sm font-semibold text-gray-700 mt-4 mb-3">
                Pending Invites ({invites.length})
              </Text>
              {invites.map((inv) => (
                <View key={inv.id} className="mb-3 bg-gray-50 rounded-xl px-3 py-2">
                  <View className="flex-row items-center">
                    <View className="flex-1">
                      <Text className="text-sm font-medium text-gray-800">{inv.name}</Text>
                      <Text className="text-xs text-gray-400">{inv.email}</Text>
                    </View>
                    <Badge
                      label={inv.role.charAt(0).toUpperCase() + inv.role.slice(1)}
                      variant={roleBadgeVariant(inv.role)}
                      size="sm"
                    />
                  </View>
                  <View className="flex-row gap-3 mt-2">
                    <TouchableOpacity
                      onPress={() => handleResendInvite({ email: inv.email, name: inv.name, token: inv.token })}
                      disabled={resendInvite.isPending}
                      className="px-3 py-1 bg-blue-50 border border-blue-200 rounded-lg"
                    >
                      <Text className="text-blue-600 text-xs font-medium">Resend</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => handleDeleteInvite(inv.id, inv.email)}
                      className="px-3 py-1 bg-red-50 border border-red-200 rounded-lg"
                    >
                      <Text className="text-red-500 text-xs font-medium">Cancel Invite</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))}
            </>
          )}

          {isAdmin && (
            <Button
              title="Invite Member"
              variant="secondary"
              onPress={() => setShowInviteModal(true)}
              className="mt-3"
            />
          )}
        </Card>

        {/* Notifications */}
        <View className="flex-row items-center justify-between mb-2">
          <Text className="text-xs font-semibold text-gray-400 uppercase tracking-wider">
            Notifications
          </Text>
          {savedIndicator && (
            <Text className="text-xs font-semibold text-green-600">Saved ✓</Text>
          )}
        </View>
        <Card className="mb-6">
          <View className="flex-row items-center justify-between mb-4">
            <View className="flex-1 mr-3">
              <Text className="text-sm font-semibold text-gray-900">Overdue alerts</Text>
              <Text className="text-xs text-gray-400 mt-0.5">Notify when projects or tasks are past due</Text>
            </View>
            <Switch
              value={overdueEnabled}
              onValueChange={setOverdueEnabled}
              trackColor={{ false: "#e5e7eb", true: "#3b82f6" }}
              thumbColor="#fff"
            />
          </View>
          <View className="flex-row items-center justify-between mb-4">
            <View className="flex-1 mr-3">
              <Text className="text-sm font-semibold text-gray-900">Due soon alerts</Text>
              <Text className="text-xs text-gray-400 mt-0.5">Notify for items due within 7–14 days</Text>
            </View>
            <Switch
              value={dueSoonEnabled}
              onValueChange={setDueSoonEnabled}
              trackColor={{ false: "#e5e7eb", true: "#3b82f6" }}
              thumbColor="#fff"
            />
          </View>
          {/* Member filter */}
          <View className="flex-row items-center justify-between mb-2">
            <Text className="text-sm font-semibold text-gray-700">Notify me about</Text>
            <TouchableOpacity
              onPress={() => setMultiSelect(!multiSelect)}
              className="flex-row items-center gap-1.5"
            >
              <View className={`w-4 h-4 rounded border items-center justify-center ${
                multiSelect ? "bg-blue-600 border-blue-600" : "border-gray-300 bg-white"
              }`}>
                {multiSelect && <Text className="text-white text-[10px] font-bold">✓</Text>}
              </View>
              <Text className="text-xs text-gray-500">Select Multiples</Text>
            </TouchableOpacity>
          </View>
          <View className="flex-row flex-wrap gap-2 mb-4">
            {/* All chip */}
            <TouchableOpacity
              onPress={() => toggleMember("all")}
              className={`px-3 py-1.5 rounded-xl border ${
                notifyMemberIds.includes("all") ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
              }`}
            >
              <Text className={`text-sm font-medium ${notifyMemberIds.includes("all") ? "text-white" : "text-gray-700"}`}>
                All
              </Text>
            </TouchableOpacity>
            {/* Individual member chips */}
            {members.map((m) => {
              const selected = notifyMemberIds.includes(m.id);
              return (
                <TouchableOpacity
                  key={m.id}
                  onPress={() => toggleMember(m.id)}
                  className={`flex-row items-center gap-1.5 px-3 py-1.5 rounded-xl border ${
                    selected ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                  }`}
                >
                  <View
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: selected ? "#fff" : (m.color_hex ?? "#3b82f6") }}
                  />
                  <Text className={`text-sm font-medium ${selected ? "text-white" : "text-gray-700"}`}>
                    {m.display_name}
                  </Text>
                </TouchableOpacity>
              );
            })}
          </View>

          <Text className="text-sm font-semibold text-gray-700 mb-2">Reminder time</Text>
          <View className="flex-row flex-wrap gap-2 mb-4">
            {[7, 8, 9, 12, 17, 20].map((h) => (
              <TouchableOpacity
                key={h}
                onPress={() => setReminderHour(h)}
                className={`px-3 py-1.5 rounded-xl border ${
                  reminderHour === h ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                }`}
              >
                <Text className={`text-sm font-medium ${reminderHour === h ? "text-white" : "text-gray-700"}`}>
                  {h === 12 ? "12 PM" : h < 12 ? `${h} AM` : `${h - 12} PM`}
                </Text>
              </TouchableOpacity>
            ))}
          </View>
          <Text className="text-sm font-semibold text-gray-700 mb-2">Frequency</Text>
          <View className="flex-row flex-wrap gap-2">
            {([
              { label: "Daily", value: "daily" },
              { label: "Every 2 Days", value: "every_other_day" },
              { label: "Weekly", value: "weekly" },
              { label: "Monthly", value: "monthly" },
            ] as const).map((f) => (
              <TouchableOpacity
                key={f.value}
                onPress={() => setReminderFrequency(f.value)}
                className={`px-4 py-2 rounded-xl border items-center ${
                  reminderFrequency === f.value ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                }`}
              >
                <Text className={`text-xs font-medium ${reminderFrequency === f.value ? "text-white" : "text-gray-700"}`}>
                  {f.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* Master opt-out */}
          <View className="mt-5 pt-4 border-t border-gray-100">
            {notificationsEnabled ? (
              <TouchableOpacity
                onPress={() => setNotificationsEnabled(false)}
                className="rounded-xl py-2.5 px-4 items-center bg-red-50 border border-red-200"
              >
                <Text className="text-sm font-semibold text-red-600">Turn off Notifications</Text>
              </TouchableOpacity>
            ) : (
              <>
                <Text className="text-xs text-gray-500 mb-3 text-center">
                  Notifications are off. You won&apos;t receive any reminder emails.
                </Text>
                <TouchableOpacity
                  onPress={() => setNotificationsEnabled(true)}
                  className="rounded-xl py-2.5 px-4 items-center bg-blue-600 border border-blue-600"
                >
                  <Text className="text-sm font-semibold text-white">Turn Notifications Back On</Text>
                </TouchableOpacity>
              </>
            )}
          </View>
        </Card>

        {/* Test Reminder */}
        <Text className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
          Test
        </Text>
        <Card className="mb-6">
          <Text className="text-sm font-semibold text-gray-800 mb-1">Test Reminder Email</Text>
          <Text className="text-xs text-gray-500 mb-4">
            Send a sample daily digest to your email to preview the reminder format.
          </Text>
          <TouchableOpacity
            onPress={handleTestReminder}
            disabled={testReminderLoading}
            className={`rounded-xl py-2.5 px-4 items-center ${testReminderLoading ? "bg-gray-100" : "bg-orange-50 border border-orange-200"}`}
          >
            <Text style={{ color: testReminderLoading ? "#9ca3af" : "#FC9853" }} className="text-sm font-semibold">
              {testReminderLoading ? "Sending…" : "Send Test Reminder"}
            </Text>
          </TouchableOpacity>
        </Card>

        {/* Account */}
        <Text className="text-xs font-semibold text-gray-400 uppercase tracking-wider mb-2">
          Account
        </Text>
        <Card className="mb-6">
          <Text className="text-sm text-gray-500 mb-4">Signed in as {user?.email}</Text>
          <Button title="Sign Out" variant="danger" onPress={handleSignOut} />
        </Card>
      </ScrollView>

      {/* Birthday Modal */}
      <Modal
        visible={!!birthdayEdit}
        animationType="fade"
        transparent
        onRequestClose={() => setBirthdayEdit(null)}
      >
        <View className="flex-1 bg-black/40 items-center justify-center px-8">
          <View className="bg-white rounded-2xl p-5 w-full max-w-[360px]">
            <Text className="text-base font-semibold text-gray-900 mb-1">
              {birthdayEdit?.name}'s birthday
            </Text>
            <Text className="text-sm text-gray-500 mb-4">
              Bought Birthday gifts on {birthdayEdit?.name}'s list are cleared the day after.
            </Text>
            <TextInput
              className="bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-900 mb-4"
              value={birthdayEdit?.text ?? ""}
              onChangeText={(text) => setBirthdayEdit((b) => (b ? { ...b, text } : b))}
              placeholder="MM/DD"
              placeholderTextColor="#9ca3af"
              keyboardType="numbers-and-punctuation"
              autoFocus
            />
            <Button
              title="Save"
              onPress={() => handleSaveBirthday()}
              loading={updateMemberBirthday.isPending}
              disabled={!birthdayEdit?.text.trim()}
            />
            <TouchableOpacity onPress={() => handleSaveBirthday(true)} className="py-2 items-center mt-1">
              <Text className="text-red-400 text-sm">Remove birthday</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setBirthdayEdit(null)} className="py-2 items-center">
              <Text className="text-gray-400 text-sm">Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* Invite Modal */}
      <Modal
        visible={showInviteModal}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowInviteModal(false)}
      >
        <SafeAreaView className="flex-1 bg-gray-50">
          <View className="flex-row items-center px-4 py-3 border-b border-gray-100 bg-white">
            <TouchableOpacity onPress={() => setShowInviteModal(false)} className="mr-4">
              <Text className="text-blue-600 text-base">Cancel</Text>
            </TouchableOpacity>
            <Text className="flex-1 text-lg font-semibold text-gray-900">Invite Member</Text>
          </View>

          <ScrollView contentContainerClassName="px-4 py-4" keyboardShouldPersistTaps="handled">
            <Text className="text-sm font-medium text-gray-700 mb-1">Name</Text>
            <TextInput
              className="bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-900 mb-4"
              value={inviteName}
              onChangeText={setInviteName}
              placeholder="e.g. Jane Smith"
              placeholderTextColor="#9ca3af"
              autoCapitalize="words"
            />

            <Text className="text-sm font-medium text-gray-700 mb-1">Email</Text>
            <TextInput
              className="bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-900 mb-4"
              value={inviteEmail}
              onChangeText={setInviteEmail}
              placeholder="jane@example.com"
              placeholderTextColor="#9ca3af"
              keyboardType="email-address"
              autoCapitalize="none"
            />

            <Text className="text-sm font-medium text-gray-700 mb-2">Role</Text>
            <View className="flex-row gap-2 mb-6">
              {ROLES.map((r) => (
                <TouchableOpacity
                  key={r.value}
                  onPress={() => setInviteRole(r.value)}
                  className={`flex-1 py-2.5 rounded-xl border items-center ${
                    inviteRole === r.value ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                  }`}
                >
                  <Text className={`text-sm font-semibold ${inviteRole === r.value ? "text-white" : "text-gray-700"}`}>
                    {r.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <View className="bg-gray-100 rounded-xl p-3 mb-6">
              <Text className="text-xs text-gray-500 font-semibold mb-1">Role permissions</Text>
              <Text className="text-xs text-gray-400">Admin — full access, can manage members</Text>
              <Text className="text-xs text-gray-400">Editor — create and edit everything</Text>
              <Text className="text-xs text-gray-400">Viewer — read-only access</Text>
            </View>

            <Button
              title="Send Invite"
              onPress={handleSendInvite}
              loading={sendInvite.isPending}
              disabled={!inviteName.trim() || !inviteEmail.trim()}
            />
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}
