import React, { useState, useEffect, useRef } from "react";
import {
  View,
  Text,
  TouchableOpacity,
  RefreshControl,
  Modal,
  ScrollView,
  TextInput,
  Switch,
} from "react-native";
import { showAlert, showConfirm } from "@/lib/alert";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useNavStore } from "@/stores/navStore";
import { SafeAreaView } from "react-native-safe-area-context";
import { notificationSuccess } from "@/lib/haptics";
import { useHouseholdStore } from "@/stores/householdStore";
import {
  useRecurringTasks,
  useCompleteRecurringTask,
  useUpdateRecurringTask,
  useDeleteRecurringTask,
} from "@/hooks/useRecurringTasks";
import { useTasks, useCompleteTask, useDeleteTask } from "@/hooks/useTasks";
import {
  useAllProjectTasks,
  useUpdateProjectTask,
  useDeleteProjectTask,
  useCompleteProjectChecklistItem,
} from "@/hooks/useProjectTasks";
import { useAuthStore } from "@/stores/authStore";
import { useFilterStore } from "@/stores/filterStore";
import { useCompletedStore, runUncomplete } from "@/stores/completedStore";
import { useAppRefresh } from "@/hooks/useAppRefresh";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { GardenPicker } from "@/components/ui/GardenPicker";
import { MemberAvatar } from "@/components/ui/MemberAvatar";
import { isOverdue, isDueSoon, isDueToday, isDueTomorrow, dueTier, formatDate, formatDateShort, toISODateString, taskBadgeLabel, parseTimeToMinutes, normalizeTimeTo12h, normalizeTimeTo24h } from "@/utils/dateUtils";
import { frequencyLabel as getFreqLabel, frequencyToDays, frequencyLabelFromRule, firstFutureOccurrence } from "@/utils/scheduleUtils";
import type { RecurringTask, Task, ProjectTask, FrequencyType } from "@/types/app.types";
import { AppHeader } from "@/components/ui/AppHeader";
import { RepeatPickerModal } from "@/components/ui/RepeatPicker";
import { SearchBar } from "@/components/ui/SearchBar";
import { matchesQuery } from "@/utils/searchUtils";

type TaskMode = "low-lift" | "project-adjacent";

// ── Low-Lift Card ─────────────────────────────────────────────────────────────
function dueTierToVariant(dateStr: string): "danger" | "due_today" | "due_tomorrow" | "due_soon" | "default" {
  const tier = dueTier(dateStr);
  if (tier === "overdue") return "danger";
  if (tier === "due_today") return "due_today";
  if (tier === "due_tomorrow") return "due_tomorrow";
  if (tier === "due_soon") return "due_soon";
  return "default";
}

function LowLiftCard({ task, onPress, onComplete, struck }: { task: RecurringTask; onPress: () => void; onComplete: () => void; struck?: boolean }) {
  const { members } = useHouseholdStore();
  const assignee = members.find((m) => m.id === task.assigned_member_id);

  return (
    <TouchableOpacity onPress={onPress}>
      <Card className="mb-3">
        <View className="flex-row items-start justify-between">
          <View className="flex-1 mr-3">
            <Text className={`text-base font-semibold ${struck ? "text-gray-400 line-through" : "text-gray-900"}`}>{task.title}</Text>
            {task.description ? (
              <Text className={`text-sm mt-0.5 ${struck ? "text-gray-300 line-through" : "text-gray-500"}`} numberOfLines={2}>{task.description}</Text>
            ) : null}
            <View className="flex-row items-center mt-1.5 gap-2 flex-wrap">
              <Badge
                label={taskBadgeLabel(task.next_due_date, (task as any).time_of_day)}
                variant={struck ? "default" : dueTierToVariant(task.next_due_date)}
                size="sm"
              />
              <Text className="text-xs text-gray-400">
                {getFreqLabel(task.frequency_type, task.frequency_days)}
              </Text>
            </View>
          </View>
          <View className="items-end gap-2">
            {assignee && <MemberAvatar member={assignee} size="sm" />}
            <CompleteButton struck={struck} onPress={onComplete} />
          </View>
        </View>
      </Card>
    </TouchableOpacity>
  );
}

// Shared Done / Undo button. Tapping toggles completion: green "Done" when
// active, filled "✓ Undo" when the item is crossed-off (struck-through).
function CompleteButton({ struck, onPress }: { struck?: boolean; onPress: () => void }) {
  return (
    <TouchableOpacity
      onPress={(e) => { e.stopPropagation(); onPress(); }}
      className={`rounded-lg px-3 py-1.5 ${struck ? "bg-green-600" : "bg-green-100"}`}
    >
      <Text className={`text-xs font-semibold ${struck ? "text-white" : "text-green-700"}`}>
        {struck ? "✓ Undo" : "Done"}
      </Text>
    </TouchableOpacity>
  );
}

// ── Project Adjacent Card ─────────────────────────────────────────────────────
function ProjectAdjacentCard({
  task,
  projectTitle,
  onPress,
  onComplete,
  struck,
}: {
  task: ProjectTask & { notes?: string | null };
  projectTitle?: string;
  onPress: () => void;
  onComplete: () => void;
  struck?: boolean;
}) {
  const { members } = useHouseholdStore();
  const assignee = task.assigned_member_id
    ? members.find((m) => m.id === task.assigned_member_id)
    : null;
  return (
    <TouchableOpacity onPress={onPress}>
      <Card className="mb-3">
        <View className="flex-row items-start justify-between">
          <View className="flex-1 mr-2">
            <Text className={`text-base font-semibold ${struck ? "text-gray-400 line-through" : "text-gray-900"}`}>{task.title}</Text>
            {projectTitle && (
              <Text className={`text-xs mt-0.5 font-medium ${struck ? "text-blue-300 line-through" : "text-blue-500"}`}>
                {projectTitle} · {task.checklist_name ?? "General"}
              </Text>
            )}
            {(task as any).notes ? (
              <Text className={`text-sm mt-0.5 ${struck ? "text-gray-300 line-through" : "text-gray-500"}`} numberOfLines={2}>
                {(task as any).notes}
              </Text>
            ) : null}
            {task.due_date && (
              <View className="mt-1.5">
                <Badge
                  label={taskBadgeLabel(task.due_date)}
                  variant={struck ? "default" : dueTierToVariant(task.due_date)}
                  size="sm"
                />
              </View>
            )}
          </View>
          <View className="items-end gap-2">
            {assignee && <MemberAvatar member={assignee} size="sm" />}
            <CompleteButton struck={struck} onPress={onComplete} />
          </View>
        </View>
      </Card>
    </TouchableOpacity>
  );
}

// ── Standalone Task Card ──────────────────────────────────────────────────────
function StandaloneTaskCard({ task, onPress, onComplete, struck }: { task: Task; onPress: () => void; onComplete: () => void; struck?: boolean }) {
  const { members } = useHouseholdStore();
  const assignee = task.assigned_member_id
    ? members.find((m) => m.id === task.assigned_member_id)
    : null;

  return (
    <TouchableOpacity onPress={onPress}>
      <Card className="mb-3">
        <View className="flex-row items-start justify-between">
          <View className="flex-1 mr-2">
            <Text className={`text-base font-semibold ${struck ? "text-gray-400 line-through" : "text-gray-900"}`}>{task.title}</Text>
            {task.notes ? (
              <Text className={`text-sm mt-0.5 ${struck ? "text-gray-300 line-through" : "text-gray-500"}`} numberOfLines={2}>{task.notes}</Text>
            ) : null}
            {task.due_date && (
              <View className="mt-1.5">
                <Badge
                  label={taskBadgeLabel(task.due_date)}
                  variant={struck ? "default" : dueTierToVariant(task.due_date)}
                  size="sm"
                />
              </View>
            )}
          </View>
          <View className="items-end gap-2">
            {assignee && <MemberAvatar member={assignee} size="sm" />}
            <CompleteButton struck={struck} onPress={onComplete} />
          </View>
        </View>
      </Card>
    </TouchableOpacity>
  );
}

export default function TasksScreen() {
  const router = useRouter();
  const { openTaskId, openStandaloneId, focus: focusTaskId, kind: focusKind } = useLocalSearchParams<{ openTaskId?: string; openStandaloneId?: string; focus?: string; kind?: string }>();
  const { household, members } = useHouseholdStore();
  const { user } = useAuthStore();
  // When the user arrives via a deep link (openTaskId / openStandaloneId from
  // Home), closing the task modal should return them to the tab they came
  // from instead of stranding them on the Tasks tab.
  const previousTabRoute = useNavStore((s) => s.previousTabRoute);
  const cameFromDeepLink = useRef(false);

  const [mode, setMode] = useState<TaskMode>("low-lift");
  const { refreshing: appRefreshing, onRefresh: appOnRefresh } = useAppRefresh();
  const { memberFilter: ownerFilter, toggleMember: toggleOwnerFilter } = useFilterStore();
  const [filterDue, setFilterDue] = useState<"overdue" | "due_soon" | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const hideCompleted = useFilterStore((s) => s.hideCompleted["tasks"] ?? false);
  const toggleHideCompleted = useFilterStore((s) => s.toggleHideCompleted);
  const struckIds = useCompletedStore((s) => s.ids);
  const taskActiveFilterCount = (ownerFilter.length > 0 ? 1 : 0) + (filterDue ? 1 : 0) + (hideCompleted ? 1 : 0);
  const [searchQuery, setSearchQuery] = useState("");

  const currentMember = members.find((m) => m.user_id === user?.id);

  // Low-Lift (Recurring)
  const { data: recurringTasks = [], isLoading: loadingRecurring, refetch: refetchRecurring } =
    useRecurringTasks(household?.id);
  const completeRecurring = useCompleteRecurringTask();
  const updateRecurring = useUpdateRecurringTask();
  const deleteRecurring = useDeleteRecurringTask();

  // Project Adjacent — project_tasks across household
  const { data: projectTasks = [], isLoading: loadingPA, refetch: refetchPA } =
    useAllProjectTasks(household?.id);
  const updateProjectTask = useUpdateProjectTask();
  const deleteProjectTask = useDeleteProjectTask();
  const completeProjectTask = useCompleteProjectChecklistItem();

  // Standalone tasks (no project link)
  const { data: standaloneTasks = [], isLoading: loadingStandalone, refetch: refetchStandalone } =
    useTasks(household?.id);
  const completeStandalone = useCompleteTask();
  const deleteStandalone = useDeleteTask();

  const isLoading = loadingRecurring || loadingPA || loadingStandalone;
  const refetch = () => { refetchRecurring(); refetchPA(); refetchStandalone(); };

  // ── Low-Lift edit modal ───────────────────────────────────────────────────
  const [editingLowLift, setEditingLowLift] = useState<RecurringTask | null>(null);
  const [llTitle, setLlTitle] = useState("");
  const [llNotes, setLlNotes] = useState("");
  const [llAnchorDate, setLlAnchorDate] = useState("");
  const [llTimeOfDay, setLlTimeOfDay] = useState("");
  const [llFreqType, setLlFreqType] = useState<FrequencyType>("monthly");
  const [llCustomDays, setLlCustomDays] = useState("");
  const [llAssignedId, setLlAssignedId] = useState<string | undefined>(undefined);
  const [llIsPersonal, setLlIsPersonal] = useState(false);
  const [llGardenId, setLlGardenId] = useState<string | null>(null);
  const [llShowRepeatPicker, setLlShowRepeatPicker] = useState(false);
  const [llRepeatLabel, setLlRepeatLabel] = useState("");
  const [llDaysOfWeek, setLlDaysOfWeek] = useState<number[] | null>(null);
  const [llNthWeek, setLlNthWeek] = useState<number | null>(null);
  const [llNthWeekday, setLlNthWeekday] = useState<number | null>(null);

  // Auto-save state for low-lift modal
  const llInitialRef = useRef<{ title: string; notes: string; anchor: string; time: string; freq: string; days: string; assigned: string | undefined; personal?: boolean; garden?: string | null; dow?: string; nw?: number | null; nwd?: number | null } | null>(null);
  const llAutoSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [llSaved, setLlSaved] = useState(false);

  const openLowLiftEdit = (task: RecurringTask) => {
    updateRecurring.reset();
    setEditingLowLift(task);
    setLlTitle(task.title);
    setLlNotes(task.description ?? "");
    setLlAnchorDate(task.anchor_date);
    setLlTimeOfDay((task as any).time_of_day ? normalizeTimeTo12h((task as any).time_of_day) : "");
    setLlFreqType(task.frequency_type);
    setLlCustomDays(String(task.frequency_days));
    setLlAssignedId(task.assigned_member_id ?? undefined);
    setLlIsPersonal(task.is_personal);
    setLlGardenId(task.garden_area_id ?? null);
    const taskDow = (task as any).days_of_week ?? null;
    const taskNw = (task as any).nth_week ?? null;
    const taskNwd = (task as any).nth_weekday ?? null;
    setLlDaysOfWeek(taskDow);
    setLlNthWeek(taskNw);
    setLlNthWeekday(taskNwd);
    setLlRepeatLabel(
      task.frequency_type === "no_repeat"
        ? "Doesn't Repeat"
        : frequencyLabelFromRule(task.frequency_type, task.frequency_days, {
            daysOfWeek: taskDow,
            nthWeek: taskNw,
            nthWeekday: taskNwd,
          })
    );
    setLlSaved(false);
    llInitialRef.current = {
      title: task.title, notes: task.description ?? "", anchor: task.anchor_date,
      time: (task as any).time_of_day ?? "", freq: task.frequency_type,
      days: String(task.frequency_days), assigned: task.assigned_member_id ?? undefined,
      personal: task.is_personal,
      garden: task.garden_area_id ?? null,
      dow: JSON.stringify(taskDow ?? []),
      nw: taskNw,
      nwd: taskNwd,
    };
  };

  // When navigated here from Home with a specific task ID, auto-open that task.
  useEffect(() => {
    if (!openTaskId || recurringTasks.length === 0) return;
    const task = recurringTasks.find((t) => t.id === openTaskId);
    if (task) {
      cameFromDeepLink.current = true;
      openLowLiftEdit(task);
    }
  }, [openTaskId, recurringTasks]);

  useEffect(() => {
    if (!openStandaloneId || standaloneTasks.length === 0) return;
    const task = standaloneTasks.find((t) => t.id === openStandaloneId);
    if (task) {
      cameFromDeepLink.current = true;
      setMode("low-lift");
      openStandaloneEdit(task);
    }
  }, [openStandaloneId, standaloneTasks]);

  // Deep-link from WBR: ?focus={id}&kind={recurring|task}
  useEffect(() => {
    if (!focusTaskId) return;
    if (focusKind === "recurring") {
      const t = recurringTasks.find((rt) => rt.id === focusTaskId);
      if (t) {
        cameFromDeepLink.current = true;
        setMode("low-lift");
        openLowLiftEdit(t);
      }
    } else if (focusKind === "task") {
      const t = standaloneTasks.find((st) => st.id === focusTaskId);
      if (t) {
        cameFromDeepLink.current = true;
        setMode("low-lift");
        openStandaloneEdit(t);
      }
    }
  }, [focusTaskId, focusKind, recurringTasks, standaloneTasks]);

  const doSaveLowLift = async () => {
    if (!editingLowLift || !llTitle.trim() || !household) return;
    const freqDays = llFreqType === "custom"
      ? parseInt(llCustomDays || "30", 10)
      : frequencyToDays(llFreqType);
    const anchor = llAnchorDate || toISODateString(new Date());
    const anchorParts = anchor.split("-").map(Number);
    const anchorLocal = new Date(anchorParts[0], anchorParts[1] - 1, anchorParts[2]);
    // Always advance to the next on-cadence date ≥ today so editing a task
    // whose anchor is in the past doesn't snap the badge backwards.
    const nextDue = firstFutureOccurrence(
      llFreqType,
      freqDays,
      anchorLocal,
      { daysOfWeek: llDaysOfWeek, nthWeek: llNthWeek, nthWeekday: llNthWeekday }
    );
    try {
      await updateRecurring.mutateAsync({
        id: editingLowLift.id,
        householdId: household.id,
        updates: {
          title: llTitle.trim(),
          description: llNotes.trim() || null,
          anchor_date: anchor,
          next_due_date: nextDue,
          frequency_type: llFreqType,
          frequency_days: freqDays,
          assigned_member_id: llAssignedId ?? null,
          time_of_day: llTimeOfDay.trim() ? normalizeTimeTo24h(llTimeOfDay.trim()) : null,
          is_personal: llIsPersonal,
          garden_area_id: llGardenId,
          days_of_week: llDaysOfWeek,
          nth_week: llNthWeek,
          nth_weekday: llNthWeekday,
        },
      });
      // Update local state to the normalized value so the field shows 12hr
      const normalizedTime = llTimeOfDay.trim() ? normalizeTimeTo12h(llTimeOfDay.trim()) : "";
      if (normalizedTime !== llTimeOfDay) setLlTimeOfDay(normalizedTime);
      llInitialRef.current = {
        title: llTitle, notes: llNotes, anchor: llAnchorDate,
        time: normalizedTime || llTimeOfDay, freq: llFreqType, days: llCustomDays,
        assigned: llAssignedId, personal: llIsPersonal, garden: llGardenId,
        dow: JSON.stringify(llDaysOfWeek ?? []), nw: llNthWeek, nwd: llNthWeekday,
      };
      setLlSaved(true);
      setTimeout(() => setLlSaved(false), 2000);
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  // Auto-save low-lift edits after 3s of inactivity
  useEffect(() => {
    if (!editingLowLift || !llInitialRef.current) return;
    const init = llInitialRef.current;
    const dirty = llTitle !== init.title || llNotes !== init.notes || llAnchorDate !== init.anchor
      || llTimeOfDay !== init.time || llFreqType !== init.freq || llCustomDays !== init.days
      || llAssignedId !== init.assigned || llIsPersonal !== init.personal
      || llGardenId !== (init.garden ?? null)
      || JSON.stringify(llDaysOfWeek ?? []) !== (init.dow ?? "[]")
      || llNthWeek !== (init.nw ?? null)
      || llNthWeekday !== (init.nwd ?? null);
    if (!dirty) return;
    if (llAutoSaveRef.current) clearTimeout(llAutoSaveRef.current);
    llAutoSaveRef.current = setTimeout(() => { doSaveLowLift(); }, 1000);
    return () => { if (llAutoSaveRef.current) clearTimeout(llAutoSaveRef.current); };
  }, [llTitle, llNotes, llAnchorDate, llTimeOfDay, llFreqType, llCustomDays, llAssignedId, llIsPersonal, llGardenId, llDaysOfWeek, llNthWeek, llNthWeekday]);

  const handleDoneLowLift = async () => {
    if (llAutoSaveRef.current) {
      clearTimeout(llAutoSaveRef.current);
      llAutoSaveRef.current = null;
      await doSaveLowLift();
    }
    setEditingLowLift(null);
    if (cameFromDeepLink.current) {
      cameFromDeepLink.current = false;
      router.replace(previousTabRoute as any);
    }
  };

  const handleCompleteLowLift = async (task: RecurringTask) => {
    // Cancel any pending auto-save to prevent it from overwriting the advanced due date
    if (llAutoSaveRef.current) {
      clearTimeout(llAutoSaveRef.current);
      llAutoSaveRef.current = null;
    }
    await notificationSuccess();
    if (!currentMember) return;
    try {
      await completeRecurring.mutateAsync({ task, completedBy: currentMember.id });
      setEditingLowLift(null);
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleDeleteLowLift = (task: RecurringTask) => {
    if (!household) return;
    showConfirm(
      "Delete task?",
      `Remove "${task.title}"?`,
      async () => {
        try {
          await deleteRecurring.mutateAsync({ id: task.id, householdId: household.id });
          setEditingLowLift(null);
        } catch (e: any) {
          showAlert("Error", e.message);
        }
      },
      true
    );
  };

  // ── Project Adjacent edit modal ──────────────────────────────────────────
  const [editingPA, setEditingPA] = useState<(ProjectTask & { notes?: string | null; project_title?: string }) | null>(null);
  const [paTitle, setPaTitle] = useState("");
  const [paNotes, setPaNotes] = useState("");
  const [paDueDate, setPaDueDate] = useState("");
  const [paAssignedId, setPaAssignedId] = useState<string | undefined>(undefined);

  // Standalone task edit modal
  const [editingStandalone, setEditingStandalone] = useState<Task | null>(null);
  const [stTitle, setStTitle] = useState("");
  const [stNotes, setStNotes] = useState("");
  const [stDueDate, setStDueDate] = useState("");
  const [stAssignedId, setStAssignedId] = useState<string | undefined>(undefined);
  const [stIsPersonal, setStIsPersonal] = useState(false);
  const [stGardenId, setStGardenId] = useState<string | null>(null);
  const stInitialRef = useRef<{ title: string; notes: string; due: string; assigned: string | undefined; personal: boolean; garden: string | null } | null>(null);
  const stAutoSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [stSaved, setStSaved] = useState(false);

  // Auto-save state for PA modal
  const paInitialRef = useRef<{ title: string; notes: string; due: string; assigned: string | undefined } | null>(null);
  const paAutoSaveRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [paSaved, setPaSaved] = useState(false);

  const openPAEdit = (task: ProjectTask & { notes?: string | null; project_title?: string }) => {
    updateProjectTask.reset();
    setEditingPA(task);
    setPaTitle(task.title);
    setPaNotes((task as any).notes ?? "");
    setPaDueDate(task.due_date ?? "");
    setPaAssignedId(task.assigned_member_id ?? undefined);
    setPaSaved(false);
    paInitialRef.current = { title: task.title, notes: (task as any).notes ?? "", due: task.due_date ?? "", assigned: task.assigned_member_id ?? undefined };
  };

  const openStandaloneEdit = (task: Task) => {
    setEditingStandalone(task);
    setStTitle(task.title);
    setStNotes(task.notes ?? "");
    setStDueDate(task.due_date ?? "");
    setStAssignedId(task.assigned_member_id ?? undefined);
    setStIsPersonal(task.is_personal ?? false);
    setStGardenId(task.garden_area_id ?? null);
    setStSaved(false);
    stInitialRef.current = { title: task.title, notes: task.notes ?? "", due: task.due_date ?? "", assigned: task.assigned_member_id ?? undefined, personal: task.is_personal ?? false, garden: task.garden_area_id ?? null };
  };

  const doSavePA = async () => {
    if (!editingPA || !paTitle.trim()) return;
    try {
      await updateProjectTask.mutateAsync({
        id: editingPA.id,
        project_id: editingPA.project_id,
        updates: {
          title: paTitle.trim(),
          notes: paNotes.trim() || null,
          due_date: paDueDate || null,
          assigned_member_id: paAssignedId ?? null,
        },
      });
      paInitialRef.current = { title: paTitle, notes: paNotes, due: paDueDate, assigned: paAssignedId };
      setPaSaved(true);
      setTimeout(() => setPaSaved(false), 2000);
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  useEffect(() => {
    if (!editingPA || !paInitialRef.current) return;
    const init = paInitialRef.current;
    const dirty = paTitle !== init.title || paNotes !== init.notes || paDueDate !== init.due || paAssignedId !== init.assigned;
    if (!dirty) return;
    if (paAutoSaveRef.current) clearTimeout(paAutoSaveRef.current);
    paAutoSaveRef.current = setTimeout(() => { doSavePA(); }, 1000);
    return () => { if (paAutoSaveRef.current) clearTimeout(paAutoSaveRef.current); };
  }, [paTitle, paNotes, paDueDate, paAssignedId]);

  const handleDonePA = async () => {
    if (paAutoSaveRef.current) {
      clearTimeout(paAutoSaveRef.current);
      paAutoSaveRef.current = null;
      await doSavePA();
    }
    setEditingPA(null);
  };

  const handleCompletePA = async (task: ProjectTask) => {
    if (paAutoSaveRef.current) {
      clearTimeout(paAutoSaveRef.current);
      paAutoSaveRef.current = null;
    }
    await notificationSuccess();
    try {
      await completeProjectTask.mutateAsync({ task, completedByMemberId: currentMember?.id ?? null });
      setEditingPA(null);
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleDeletePA = (task: ProjectTask) => {
    showConfirm(
      "Delete task?",
      `Remove "${task.title}" from the checklist?`,
      async () => {
        try {
          await deleteProjectTask.mutateAsync({ id: task.id, project_id: task.project_id });
          setEditingPA(null);
        } catch (e: any) {
          showAlert("Error", e.message);
        }
      },
      true
    );
  };

  const doSaveStandalone = async () => {
    if (!editingStandalone || !stTitle.trim() || !household) return;
    try {
      const { supabase } = await import("@/lib/supabase");
      const { error } = await supabase
        .from("tasks")
        .update({ title: stTitle.trim(), notes: stNotes.trim() || null, due_date: stDueDate || null, assigned_member_id: stAssignedId ?? null, is_personal: stIsPersonal, garden_area_id: stGardenId })
        .eq("id", editingStandalone.id);
      if (error) throw error;
      refetchStandalone();
      stInitialRef.current = { title: stTitle, notes: stNotes, due: stDueDate, assigned: stAssignedId, personal: stIsPersonal, garden: stGardenId };
      setStSaved(true);
      setTimeout(() => setStSaved(false), 2000);
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  useEffect(() => {
    if (!editingStandalone || !stInitialRef.current) return;
    const init = stInitialRef.current;
    const dirty = stTitle !== init.title || stNotes !== init.notes || stDueDate !== init.due || stAssignedId !== init.assigned || stIsPersonal !== init.personal || stGardenId !== init.garden;
    if (!dirty) return;
    if (stAutoSaveRef.current) clearTimeout(stAutoSaveRef.current);
    stAutoSaveRef.current = setTimeout(() => { doSaveStandalone(); }, 1000);
    return () => { if (stAutoSaveRef.current) clearTimeout(stAutoSaveRef.current); };
  }, [stTitle, stNotes, stDueDate, stAssignedId, stIsPersonal, stGardenId]);

  const handleDoneStandalone = async () => {
    if (stAutoSaveRef.current) {
      clearTimeout(stAutoSaveRef.current);
      stAutoSaveRef.current = null;
      await doSaveStandalone();
    }
    setEditingStandalone(null);
    if (cameFromDeepLink.current) {
      cameFromDeepLink.current = false;
      router.replace(previousTabRoute as any);
    }
  };

  const handleCompleteStandalone = async (task: Task) => {
    if (stAutoSaveRef.current) {
      clearTimeout(stAutoSaveRef.current);
      stAutoSaveRef.current = null;
    }
    await notificationSuccess();
    try {
      await completeStandalone.mutateAsync({ id: task.id, householdId: household!.id });
      setEditingStandalone(null);
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleDeleteStandalone = (task: Task) => {
    showConfirm(
      "Delete task?",
      `Remove "${task.title}"?`,
      async () => {
        try {
          await deleteStandalone.mutateAsync({ id: task.id, householdId: household!.id });
          setEditingStandalone(null);
        } catch (e: any) {
          showAlert("Error", e.message);
        }
      },
      true
    );
  };

  // Direct-complete / uncomplete from card (no modal involved). Tapping the
  // button crosses the item off (struck-through); tapping again reverses it.
  const handleCardCompleteLowLift = async (task: RecurringTask) => {
    if (struckIds[task.id]) { await runUncomplete(task.id); return; }
    await notificationSuccess();
    if (!currentMember) return;
    try {
      await completeRecurring.mutateAsync({ task, completedBy: currentMember.id });
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleCardCompletePA = async (task: ProjectTask) => {
    if (struckIds[task.id]) { await runUncomplete(task.id); return; }
    await notificationSuccess();
    try {
      await completeProjectTask.mutateAsync({ task, completedByMemberId: currentMember?.id ?? null });
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleCardCompleteStandalone = async (task: Task) => {
    if (struckIds[task.id]) { await runUncomplete(task.id); return; }
    await notificationSuccess();
    if (!household) return;
    try {
      await completeStandalone.mutateAsync({ id: task.id, householdId: household.id });
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  // Personal task visibility — only show is_personal=true tasks to the assignee
  const isVisible = (assignedMemberId: string | null | undefined, isPersonal: boolean) => {
    if (!isPersonal) return true;
    return assignedMemberId === currentMember?.id;
  };

  const assigneeName = (memberId: string | null | undefined) =>
    memberId ? members.find((m) => m.id === memberId)?.display_name : null;

  // Apply owner + due filter + personal task visibility + search
  const visibleRecurring = recurringTasks.filter((t) => {
    if (hideCompleted && struckIds[t.id]) return false;
    if (!isVisible(t.assigned_member_id, t.is_personal)) return false;
    if (ownerFilter.length > 0 && !(t.assigned_member_id ? ownerFilter.includes(t.assigned_member_id) : ownerFilter.includes("__unassigned__"))) return false;
    if (filterDue === "overdue" && !isOverdue(t.next_due_date)) return false;
    if (filterDue === "due_soon" && !isDueSoon(t.next_due_date)) return false;
    if (!matchesQuery(searchQuery, t.title, t.description, assigneeName(t.assigned_member_id), getFreqLabel(t.frequency_type, t.frequency_days), t.next_due_date, (t as any).time_of_day)) return false;
    return true;
  });

  const visibleProjectTasks = projectTasks.filter((t) => {
    if (hideCompleted && struckIds[t.id]) return false;
    const personal = (t as any).is_personal ?? false;
    if (!isVisible(t.assigned_member_id, personal)) return false;
    if (ownerFilter.length > 0 && !(t.assigned_member_id ? ownerFilter.includes(t.assigned_member_id) : ownerFilter.includes("__unassigned__"))) return false;
    if (filterDue === "overdue" && !(t.due_date && isOverdue(t.due_date))) return false;
    if (filterDue === "due_soon" && !(t.due_date && isDueSoon(t.due_date))) return false;
    if (!matchesQuery(searchQuery, t.title, (t as any).notes, (t as any).project_title, t.checklist_name, assigneeName(t.assigned_member_id), t.due_date)) return false;
    return true;
  });

  const visibleStandalone = standaloneTasks.filter((t) => {
    if (hideCompleted && struckIds[t.id]) return false;
    if (!isVisible(t.assigned_member_id, t.is_personal)) return false;
    if (ownerFilter.length > 0 && !(t.assigned_member_id ? ownerFilter.includes(t.assigned_member_id) : ownerFilter.includes("__unassigned__"))) return false;
    if (filterDue === "overdue" && !(t.due_date && isOverdue(t.due_date))) return false;
    if (filterDue === "due_soon" && !(t.due_date && isDueSoon(t.due_date))) return false;
    if (!matchesQuery(searchQuery, t.title, t.notes, assigneeName(t.assigned_member_id), t.due_date)) return false;
    return true;
  });

  // Sort by date ascending, then no-time items before timed items, then by time
  const sortByDateTime = (dateA: string, timeA: string | null | undefined, dateB: string, timeB: string | null | undefined) => {
    const dateDiff = new Date(dateA).getTime() - new Date(dateB).getTime();
    if (dateDiff !== 0) return dateDiff;
    return parseTimeToMinutes(timeA) - parseTimeToMinutes(timeB);
  };

  const sortedRecurring = [...visibleRecurring].sort((a, b) =>
    sortByDateTime(a.next_due_date, (a as any).time_of_day, b.next_due_date, (b as any).time_of_day)
  );

  const sortedProjectTasks = [...visibleProjectTasks].sort((a, b) => {
    if (!a.due_date && !b.due_date) return 0;
    if (!a.due_date) return 1;
    if (!b.due_date) return -1;
    return sortByDateTime(a.due_date, null, b.due_date, null);
  });

  const sortedStandalone = [...visibleStandalone].sort((a, b) => {
    if (!a.due_date && !b.due_date) return 0;
    if (!a.due_date) return 1;
    if (!b.due_date) return -1;
    return sortByDateTime(a.due_date, null, b.due_date, null);
  });

  return (
    <SafeAreaView className="flex-1 bg-[#F6EDFF]" edges={["top"]}>
      <AppHeader compact />
      <View className="px-4 py-3 flex-row items-center">
        <Text className="text-xl font-bold text-gray-900 flex-1">Tasks</Text>
        <TouchableOpacity
          onPress={() => router.push("/(app)/(tasks)/new")}
          className="bg-blue-600 rounded-full px-4 py-2"
        >
          <Text className="text-white text-sm font-semibold">+ New</Text>
        </TouchableOpacity>
      </View>

      <View className="px-4 pb-1">
        <SearchBar
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search tasks..."
        />
      </View>

      {/* Tab toggle — Low-Lift left/default */}
      <View className="flex-row bg-gray-100 rounded-xl mx-4 mt-3 p-1">
        {(["low-lift", "project-adjacent"] as TaskMode[]).map((m) => (
          <TouchableOpacity
            key={m}
            onPress={() => setMode(m)}
            className={`flex-1 py-2 rounded-lg items-center ${mode === m ? "bg-white shadow-sm" : ""}`}
          >
            <Text className={`text-sm font-semibold ${mode === m ? "text-gray-900" : "text-gray-500"}`}>
              {m === "low-lift" ? "Low-Lift" : "Project Adjacent"}
            </Text>
          </TouchableOpacity>
        ))}
      </View>

      {/* Filters button + collapsible panel */}
      <View className="px-4 pt-2">
        <TouchableOpacity
          onPress={() => setFiltersOpen((v) => !v)}
          className="flex-row items-center self-start gap-2 px-3 py-1.5 rounded-full bg-white border border-gray-300"
        >
          <Text className="text-xs font-semibold text-gray-700">Filters</Text>
          {taskActiveFilterCount > 0 && (
            <View className="bg-blue-600 rounded-full min-w-[18px] h-[18px] items-center justify-center px-1">
              <Text className="text-white text-[10px] font-bold">{taskActiveFilterCount}</Text>
            </View>
          )}
          <Text className="text-gray-500 text-xs">{filtersOpen ? "˅" : "›"}</Text>
        </TouchableOpacity>
      </View>

      {filtersOpen && (
      <View className="px-4 pt-2 pb-3">
        {/* Assign To row */}
        <View className="flex-row items-center mb-2">
          <Text className="text-xs font-semibold text-gray-400 uppercase tracking-wide" style={{ width: 72 }}>Assign To</Text>
          <View className="flex-row flex-wrap gap-2">
            <TouchableOpacity
              onPress={() => toggleOwnerFilter("__unassigned__")}
              className={`px-3 py-1 rounded-full border ${ownerFilter.includes("__unassigned__") ? "bg-gray-700 border-gray-700" : "bg-white border-gray-300"}`}
            >
              <Text className={`text-xs font-semibold ${ownerFilter.includes("__unassigned__") ? "text-white" : "text-gray-600"}`}>All</Text>
            </TouchableOpacity>
            {members.map((m) => {
              const active = ownerFilter.includes(m.id);
              return (
                <TouchableOpacity
                  key={m.id}
                  onPress={() => toggleOwnerFilter(m.id)}
                  className={`px-3 py-1 rounded-full border ${active ? "bg-blue-600 border-blue-600" : "bg-white border-gray-300"}`}
                >
                  <Text className={`text-xs font-semibold ${active ? "text-white" : "text-gray-600"}`}>{m.display_name}</Text>
                </TouchableOpacity>
              );
            })}
          </View>
        </View>

        {/* Due row */}
        <View className="flex-row items-center">
          <Text className="text-xs font-semibold text-gray-400 uppercase tracking-wide" style={{ width: 72 }}>Due</Text>
          <View className="flex-row flex-wrap gap-2">
            <TouchableOpacity
              onPress={() => setFilterDue(null)}
              className={`px-3 py-1 rounded-full border ${filterDue === null ? "bg-gray-700 border-gray-700" : "bg-white border-gray-300"}`}
            >
              <Text className={`text-xs font-semibold ${filterDue === null ? "text-white" : "text-gray-600"}`}>All</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setFilterDue(filterDue === "overdue" ? null : "overdue")}
              className={`px-3 py-1 rounded-full border ${filterDue === "overdue" ? "bg-red-500 border-red-500" : "bg-white border-gray-300"}`}
            >
              <Text className={`text-xs font-semibold ${filterDue === "overdue" ? "text-white" : "text-gray-600"}`}>Overdue</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => setFilterDue(filterDue === "due_soon" ? null : "due_soon")}
              className={`px-3 py-1 rounded-full border ${filterDue === "due_soon" ? "bg-amber-500 border-amber-500" : "bg-white border-gray-300"}`}
            >
              <Text className={`text-xs font-semibold ${filterDue === "due_soon" ? "text-white" : "text-gray-600"}`}>Due Soon</Text>
            </TouchableOpacity>
          </View>

          <Text className="text-xs font-semibold text-gray-500 mb-2 mt-3">Crossed off</Text>
          <TouchableOpacity
            onPress={() => toggleHideCompleted("tasks")}
            className={`self-start px-3 py-1 rounded-full border flex-row items-center ${hideCompleted ? "bg-gray-700 border-gray-700" : "bg-white border-gray-300"}`}
          >
            <Text className={`text-xs font-semibold ${hideCompleted ? "text-white" : "text-gray-600"}`}>
              {hideCompleted ? "✓ " : ""}Crossed-off items are invisible
            </Text>
          </TouchableOpacity>
        </View>
      </View>
      )}

      <ScrollView
        contentContainerClassName="px-4 pt-4 pb-8"
        refreshControl={<RefreshControl refreshing={appRefreshing} onRefresh={appOnRefresh} />}
      >
        {/* ── LOW-LIFT TAB ─────────────────────────────────────────────── */}
        {mode === "low-lift" && (
          <>
            {sortedRecurring.length > 0 && (
              <>
                <Text className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">
                  Recurring
                </Text>
                {sortedRecurring.map((task) => (
                  <LowLiftCard key={task.id} task={task} struck={!!struckIds[task.id]} onPress={() => openLowLiftEdit(task)} onComplete={() => handleCardCompleteLowLift(task)} />
                ))}
              </>
            )}

            {sortedStandalone.length > 0 && (
              <>
                <Text className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3 mt-2">
                  One-Off
                </Text>
                {sortedStandalone.map((task) => (
                  <StandaloneTaskCard
                    key={task.id}
                    task={task}
                    struck={!!struckIds[task.id]}
                    onPress={() => openStandaloneEdit(task)}
                    onComplete={() => handleCardCompleteStandalone(task)}
                  />
                ))}
              </>
            )}

            {visibleRecurring.length === 0 && visibleStandalone.length === 0 && (
              <View className="items-center py-12">
                <Text className="text-4xl mb-3">🔄</Text>
                <Text className="text-base font-semibold text-gray-700">No low-lift tasks</Text>
                <Text className="text-sm text-gray-400 mt-1 text-center">
                  Recurring and one-off tasks you can knock out quickly.
                </Text>
              </View>
            )}
          </>
        )}

        {/* ── PROJECT ADJACENT TAB ─────────────────────────────────────── */}
        {mode === "project-adjacent" && (
          <>
            {sortedProjectTasks.length > 0 && (
              <>
                <Text className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-3">
                  Checklist Items
                </Text>
                {sortedProjectTasks.map((task) => (
                  <ProjectAdjacentCard
                    key={task.id}
                    task={task as any}
                    projectTitle={(task as any).project_title}
                    struck={!!struckIds[task.id]}
                    onPress={() => openPAEdit(task as any)}
                    onComplete={() => handleCardCompletePA(task)}
                  />
                ))}
              </>
            )}

            {visibleProjectTasks.length === 0 && (
              <View className="items-center py-12">
                <Text className="text-4xl mb-3">📋</Text>
                <Text className="text-base font-semibold text-gray-700">No project adjacent tasks</Text>
                <Text className="text-sm text-gray-400 mt-1 text-center">
                  Tasks tied to projects or activities.
                </Text>
              </View>
            )}
          </>
        )}
      </ScrollView>

      {/* ── LOW-LIFT EDIT MODAL ─────────────────────────────────────────── */}
      <Modal
        visible={!!editingLowLift}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={handleDoneLowLift}
      >
        <SafeAreaView className="flex-1 bg-[#F6EDFF]">
          <View className="flex-row items-center px-4 py-3 border-b border-gray-100 bg-white">
            <TouchableOpacity onPress={handleDoneLowLift} className="mr-4">
              <Text className="text-green-700 text-base">← Back</Text>
            </TouchableOpacity>
            <Text className="flex-1 text-lg font-semibold text-gray-900">Edit Task</Text>
            {llSaved
              ? <Text className="text-xs font-semibold text-green-600">Saved ✓</Text>
              : updateRecurring.isPending
                ? <Text className="text-xs text-gray-400">Saving…</Text>
                : null}
          </View>
          <ScrollView contentContainerClassName="px-4 py-4" keyboardShouldPersistTaps="handled">
            <Input label="Task Name" value={llTitle} onChangeText={setLlTitle} placeholder="e.g. Change HVAC filter" />
            <Input
              label="Notes (optional)"
              value={llNotes}
              onChangeText={setLlNotes}
              multiline
              numberOfLines={3}
              placeholder="Add details..."
            />
            <DateInput preferToday label="Start / Due Date" value={llAnchorDate} onChange={setLlAnchorDate}
              hint="Frequency repeats from this date" />
            <Input
              label="Time of Day (optional)"
              value={llTimeOfDay}
              onChangeText={setLlTimeOfDay}
              placeholder="e.g. 9:00 AM"
              hint="Used for reminder notification"
            />

            <Text className="text-sm font-medium text-gray-700 mb-2">Frequency</Text>
            <View className="mb-4">
              <View className="flex-row gap-2 mb-2">
                <TouchableOpacity
                  onPress={() => {
                    setLlFreqType("no_repeat" as FrequencyType);
                    setLlRepeatLabel("Doesn't Repeat");
                  }}
                  className={`px-4 py-2 rounded-xl border ${
                    llFreqType === "no_repeat" ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                  }`}
                >
                  <Text className={`font-medium ${llFreqType === "no_repeat" ? "text-white" : "text-gray-700"}`}>
                    Doesn't Repeat
                  </Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setLlShowRepeatPicker(true)}
                  className={`px-4 py-2 rounded-xl border ${
                    llFreqType !== "no_repeat" ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                  }`}
                >
                  <Text className={`font-medium ${llFreqType !== "no_repeat" ? "text-white" : "text-gray-700"}`}>
                    Repeat
                  </Text>
                </TouchableOpacity>
              </View>
              {llFreqType !== "no_repeat" && (
                <TouchableOpacity
                  onPress={() => setLlShowRepeatPicker(true)}
                  className="bg-blue-50 border border-blue-200 rounded-xl px-4 py-2"
                >
                  <Text className="text-blue-700 text-sm font-medium">{llRepeatLabel}</Text>
                </TouchableOpacity>
              )}
              <RepeatPickerModal
                visible={llShowRepeatPicker}
                onClose={() => setLlShowRepeatPicker(false)}
                onSelect={(result) => {
                  setLlFreqType(result.frequencyType);
                  setLlCustomDays(String(result.frequencyDays));
                  setLlRepeatLabel(result.label);
                  setLlDaysOfWeek(result.daysOfWeek ?? null);
                  setLlNthWeek(result.nthWeek ?? null);
                  setLlNthWeekday(result.nthWeekday ?? null);
                }}
                initialState={{
                  daysOfWeek: llDaysOfWeek,
                  nthWeek: llNthWeek,
                  nthWeekday: llNthWeekday,
                }}
              />
            </View>

            <View className="flex-row items-center justify-between mb-4 bg-white border border-gray-200 rounded-xl px-4 py-3">
              <View className="flex-1 mr-3">
                <Text className="text-sm font-semibold text-gray-900">Personal Task</Text>
                <Text className="text-xs text-gray-400 mt-0.5">Only visible to the assigned person</Text>
              </View>
              <Switch
                value={llIsPersonal}
                onValueChange={setLlIsPersonal}
                trackColor={{ false: "#e5e7eb", true: "#3b82f6" }}
                thumbColor="#fff"
              />
            </View>

            <GardenPicker value={llGardenId} onChange={setLlGardenId} />

            <Text className="text-sm font-medium text-gray-700 mb-2">Assign To</Text>
            <View className="flex-row flex-wrap gap-2 mb-4">
              {members.map((m) => (
                <TouchableOpacity
                  key={m.id}
                  onPress={() => setLlAssignedId(llAssignedId === m.id ? undefined : m.id)}
                  className={`px-3 py-1.5 rounded-full border ${
                    llAssignedId === m.id ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                  }`}
                >
                  <Text className={`text-sm font-medium ${llAssignedId === m.id ? "text-white" : "text-gray-700"}`}>
                    {m.display_name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Button
              title="Mark Done"
              variant="secondary"
              onPress={() => editingLowLift && handleCompleteLowLift(editingLowLift)}
              className="mb-3 bg-green-50 border border-green-200"
            />
            <TouchableOpacity
              onPress={() => editingLowLift && handleDeleteLowLift(editingLowLift)}
              className="items-center py-3"
            >
              <Text className="text-red-500 font-medium">Delete Task</Text>
            </TouchableOpacity>
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* ── PROJECT ADJACENT EDIT MODAL ─────────────────────────────────── */}
      <Modal
        visible={!!editingPA}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={handleDonePA}
      >
        <SafeAreaView className="flex-1 bg-[#F6EDFF]">
          <View className="flex-row items-center px-4 py-3 border-b border-gray-100 bg-white">
            <TouchableOpacity onPress={handleDonePA} className="mr-4">
              <Text className="text-green-700 text-base">← Back</Text>
            </TouchableOpacity>
            <Text className="flex-1 text-lg font-semibold text-gray-900">Edit Task</Text>
            {paSaved
              ? <Text className="text-xs font-semibold text-green-600">Saved ✓</Text>
              : updateProjectTask.isPending
                ? <Text className="text-xs text-gray-400">Saving…</Text>
                : null}
          </View>
          <ScrollView contentContainerClassName="px-4 py-4" keyboardShouldPersistTaps="handled">
            {editingPA?.project_title && (
              <View className="bg-blue-50 rounded-xl px-3 py-2 mb-4">
                <Text className="text-xs text-blue-600 font-medium">
                  {editingPA.project_title} · {editingPA.checklist_name ?? "General"}
                </Text>
              </View>
            )}
            <Input label="Title" value={paTitle} onChangeText={setPaTitle} placeholder="Task title" />
            <Input
              label="Notes (optional)"
              value={paNotes}
              onChangeText={setPaNotes}
              multiline
              numberOfLines={3}
              placeholder="Add details..."
            />
            <DateInput preferToday label="Due Date (optional)" value={paDueDate} onChange={setPaDueDate} />

            <Text className="text-sm font-medium text-gray-700 mb-2">Assign To</Text>
            <View className="flex-row flex-wrap gap-2 mb-4">
              {members.map((m) => (
                <TouchableOpacity
                  key={m.id}
                  onPress={() => setPaAssignedId(paAssignedId === m.id ? undefined : m.id)}
                  className={`px-3 py-1.5 rounded-full border ${
                    paAssignedId === m.id ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                  }`}
                >
                  <Text className={`text-sm font-medium ${paAssignedId === m.id ? "text-white" : "text-gray-700"}`}>
                    {m.display_name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Button
              title="Mark Done"
              variant="secondary"
              onPress={() => editingPA && handleCompletePA(editingPA)}
              className="mb-3 bg-green-50 border border-green-200"
            />
            <TouchableOpacity
              onPress={() => editingPA && handleDeletePA(editingPA)}
              className="items-center py-3"
            >
              <Text className="text-red-500 font-medium">Delete Task</Text>
            </TouchableOpacity>
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* ── STANDALONE TASK EDIT MODAL ──────────────────────────────────── */}
      <Modal
        visible={!!editingStandalone}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={handleDoneStandalone}
      >
        <SafeAreaView className="flex-1 bg-[#F6EDFF]">
          <View className="flex-row items-center px-4 py-3 border-b border-gray-100 bg-white">
            <TouchableOpacity onPress={handleDoneStandalone} className="mr-4">
              <Text className="text-green-700 text-base">← Back</Text>
            </TouchableOpacity>
            <Text className="flex-1 text-lg font-semibold text-gray-900">Edit Task</Text>
            {stSaved && <Text className="text-xs font-semibold text-green-600">Saved ✓</Text>}
          </View>
          <ScrollView contentContainerClassName="px-4 py-4" keyboardShouldPersistTaps="handled">
            <Input label="Title" value={stTitle} onChangeText={setStTitle} placeholder="Task title" />
            <Input
              label="Notes (optional)"
              value={stNotes}
              onChangeText={setStNotes}
              multiline
              numberOfLines={3}
              placeholder="Add details..."
            />
            <DateInput preferToday label="Due Date (optional)" value={stDueDate} onChange={setStDueDate} />

            <View className="flex-row items-center justify-between mb-4">
              <Text className="text-sm font-medium text-gray-700">Personal Task</Text>
              <Switch value={stIsPersonal} onValueChange={setStIsPersonal} />
            </View>

            <GardenPicker value={stGardenId} onChange={setStGardenId} />

            <Text className="text-sm font-medium text-gray-700 mb-2">Assign To</Text>
            <View className="flex-row flex-wrap gap-2 mb-4">
              {members.map((m) => (
                <TouchableOpacity
                  key={m.id}
                  onPress={() => setStAssignedId(stAssignedId === m.id ? undefined : m.id)}
                  className={`px-3 py-1.5 rounded-full border ${
                    stAssignedId === m.id ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                  }`}
                >
                  <Text className={`text-sm font-medium ${stAssignedId === m.id ? "text-white" : "text-gray-700"}`}>
                    {m.display_name}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <TouchableOpacity
              onPress={() => editingStandalone && handleCompleteStandalone(editingStandalone)}
              className="bg-green-50 border border-green-200 rounded-xl py-3 items-center mb-3"
            >
              <Text className="text-green-700 font-semibold">Mark Done</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => editingStandalone && handleDeleteStandalone(editingStandalone)}
              className="items-center py-3"
            >
              <Text className="text-red-500 font-medium">Delete Task</Text>
            </TouchableOpacity>
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}
