import React, { useState, useMemo, useEffect, useCallback } from "react";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
  Modal,
} from "react-native";
import { useRouter, useFocusEffect } from "expo-router";
import { SafeAreaView } from "react-native-safe-area-context";
import { useHouseholdStore } from "@/stores/householdStore";
import { useAuthStore } from "@/stores/authStore";
import { useFilterStore } from "@/stores/filterStore";
import { useCompletedStore, runUncomplete } from "@/stores/completedStore";
import { useProjects } from "@/hooks/useProjects";
import { useRecurringTasks, useCompleteRecurringTask } from "@/hooks/useRecurringTasks";
import { useTasks, useCompleteTask, useCompletedTasks } from "@/hooks/useTasks";
import { useServiceRecords } from "@/hooks/useServices";
import { useAllProjectTasks, useCompleteProjectChecklistItem } from "@/hooks/useProjectTasks";
import { useAllTripTasks, useCompleteTripChecklistItem, useTrips } from "@/hooks/useTrips";
import { useGoals } from "@/hooks/useGoals";
import { useCurrentPuppy } from "@/hooks/useFosterPuppy";
import { PuppyLogModal } from "@/components/foster/PuppyLogModal";
import { useIdeas } from "@/hooks/useIdeas";
import { isOverdue, isDueSoon, isDueToday, isDueTomorrow, dueTier, daysUntilDue, formatDate, formatDateShort, taskBadgeLabel, parseTimeToMinutes } from "@/utils/dateUtils";
import { centsToDisplay } from "@/utils/currencyUtils";
import { showAlert } from "@/lib/alert";
import { supabase } from "@/lib/supabase";
import { notificationSuccess } from "@/lib/haptics";
import type { ProjectWithOwners, RecurringTask, Task, ProjectTask, TripTask } from "@/types/app.types";
import { AppHeader } from "@/components/ui/AppHeader";
import { WeeklyBusinessReview } from "@/components/WeeklyBusinessReview";
import { useWowUpdates, useGenerateWow, type WowUpdate } from "@/hooks/useWowUpdates";
import {
  useGardenAdvisorRecs,
  useGenerateGardenAdvisor,
  useDismissAdvisorRec,
  useAcceptAdvisorRec,
  type AdvisorRec,
} from "@/hooks/useGardenAdvisor";
import { useHomeRealtime } from "@/hooks/useRealtimeInvalidate";
import { useSeasonScore } from "@/hooks/useSeasonScore";
import { useGardenAreas, useLogWatering } from "@/hooks/useGardenMap";
import { useGardenWatering, useGardenWeatherLogs } from "@/hooks/useGarden";
import { significantRainDates, isHotRecently, computeWaterStatus, todayISO, type WaterStatus } from "@/lib/gardenCatalog";
import type { GardenArea } from "@/types/app.types";
import { useAppRefresh } from "@/hooks/useAppRefresh";
import { useGifts } from "@/hooks/useGifts";
import { useGiftChanges } from "@/hooks/useGiftChanges";
import { useGiftSessionStore } from "@/stores/giftSessionStore";
import { GiftChangesModal } from "@/components/GiftChangesModal";

function greeting() {
  const hour = new Date().getHours();
  if (hour < 12) return "Good morning";
  if (hour < 17) return "Good afternoon";
  return "Good evening";
}

function SectionHeader({ title, count, onSeeAll, raw }: { title: string; count?: number; onSeeAll?: () => void; raw?: boolean }) {
  return (
    <View className="flex-row items-center justify-between mb-2 mt-4">
      <View className="flex-row items-center gap-2">
        <Text className={`text-sm font-bold text-gray-700 tracking-wide${raw ? "" : " uppercase"}`}>{title}</Text>
        {count !== undefined && count > 0 && (
          <View className="bg-red-500 rounded-full min-w-[18px] h-[18px] items-center justify-center px-1">
            <Text className="text-white text-xs font-bold">{count}</Text>
          </View>
        )}
      </View>
      {onSeeAll && (
        <TouchableOpacity onPress={onSeeAll}>
          <Text className="text-blue-600 text-sm">See all</Text>
        </TouchableOpacity>
      )}
    </View>
  );
}

// Collapsible section header with chevron toggle. Defaults to collapsed so the
// Home screen stays tidy; tapping the row (or the chevron) expands the list.
function CollapsibleSection({
  title,
  count,
  expanded,
  onToggle,
  children,
}: {
  title: string;
  count: number;
  expanded: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}) {
  return (
    <>
      <TouchableOpacity
        onPress={onToggle}
        activeOpacity={0.7}
        className="flex-row items-center justify-between mb-2 mt-4"
      >
        <View className="flex-row items-center gap-2">
          <Text className="text-sm font-bold text-gray-700 tracking-wide uppercase">{title}</Text>
          {count > 0 && (
            <View className="bg-red-500 rounded-full min-w-[18px] h-[18px] items-center justify-center px-1">
              <Text className="text-white text-xs font-bold">{count}</Text>
            </View>
          )}
        </View>
        <Text className="text-gray-500 text-base font-bold" style={{ width: 18, textAlign: "center" }}>
          {expanded ? "˅" : "›"}
        </Text>
      </TouchableOpacity>
      {expanded && children}
    </>
  );
}

function OverdueProjectCard({ project, onPress }: { project: ProjectWithOwners; onPress: () => void }) {
  const daysOverdue = project.expected_date
    ? Math.abs(daysUntilDue(project.expected_date))
    : 0;

  return (
    <TouchableOpacity onPress={onPress} className="rounded-xl p-3 mb-2" style={{ backgroundColor: "#F05665" }}>
      <View className="flex-row items-start justify-between">
        <View className="flex-1 mr-2">
          <Text className="text-sm font-semibold text-white" numberOfLines={1}>{project.title}</Text>
          {project.category && <Text className="text-xs text-white/70 mt-0.5">{project.category}</Text>}
        </View>
        <View className="bg-black/20 rounded-lg px-2 py-0.5">
          <Text className="text-white text-xs font-semibold">{daysOverdue}d overdue</Text>
        </View>
      </View>
    </TouchableOpacity>
  );
}

function DueSoonProjectCard({ project, onPress }: { project: ProjectWithOwners; onPress: () => void }) {
  const days = project.expected_date ? daysUntilDue(project.expected_date) : 0;

  return (
    <TouchableOpacity onPress={onPress} className="rounded-xl p-3 mb-2" style={{ backgroundColor: "#F5F55F" }}>
      <View className="flex-row items-start justify-between">
        <View className="flex-1 mr-2">
          <Text className="text-sm font-semibold text-gray-900" numberOfLines={1}>{project.title}</Text>
          {project.category && <Text className="text-xs text-gray-600 mt-0.5">{project.category}</Text>}
        </View>
        <View className="bg-black/10 rounded-lg px-2 py-0.5">
          <Text className="text-gray-800 text-xs font-semibold">
            {days === 0 ? "Due today" : `${days}d left`}
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );
}

const TIER_STYLES: Record<string, { bg: string; dateColor: string }> = {
  overdue:      { bg: "bg-red-50 border-red-200",    dateColor: "text-red-600" },
  due_today:    { bg: "bg-orange-50 border-orange-200", dateColor: "text-orange-700" },
  due_tomorrow: { bg: "bg-yellow-50 border-yellow-200", dateColor: "text-yellow-700" },
  due_soon:     { bg: "bg-green-50 border-green-200",   dateColor: "text-green-700" },
  default:      { bg: "bg-gray-50 border-gray-200",     dateColor: "text-gray-600" },
};

function tierStyle(dateStr: string) {
  return TIER_STYLES[dueTier(dateStr) ?? "default"];
}

// Shared Home Done / Undo button. Tapping toggles completion.
function HomeCompleteButton({ struck, onPress }: { struck?: boolean; onPress: () => void }) {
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

function RecurringTaskRow({
  task,
  onComplete,
  onPress,
  struck,
}: { task: RecurringTask; onComplete: () => void; onPress: () => void; struck?: boolean }) {
  const style = tierStyle(task.next_due_date);
  return (
    <TouchableOpacity onPress={onPress} className={`border rounded-xl p-3 mb-2 ${struck ? "bg-gray-50 border-gray-200" : style.bg}`}>
      <View className="flex-row items-center">
        <View className="flex-1 mr-2">
          <Text className={`text-sm font-semibold ${struck ? "text-gray-400 line-through" : "text-gray-900"}`} numberOfLines={1}>{task.title}</Text>
          <Text className="text-[10px] text-gray-400 mt-0.5 uppercase font-semibold">Task</Text>
          <Text className={`text-xs mt-0.5 ${struck ? "text-gray-300 line-through" : style.dateColor}`}>{taskBadgeLabel(task.next_due_date, (task as any).time_of_day)}</Text>
        </View>
        <HomeCompleteButton struck={struck} onPress={onComplete} />
      </View>
    </TouchableOpacity>
  );
}

function OneOffTaskRow({
  task,
  onPress,
  onComplete,
  struck,
}: { task: Task; onPress: () => void; onComplete: () => void; struck?: boolean }) {
  const style = task.due_date ? tierStyle(task.due_date) : TIER_STYLES.default;
  return (
    <TouchableOpacity onPress={onPress} className={`border rounded-xl p-3 mb-2 ${struck ? "bg-gray-50 border-gray-200" : style.bg}`}>
      <View className="flex-row items-center">
        <View className="flex-1 mr-2">
          <Text className={`text-sm font-semibold ${struck ? "text-gray-400 line-through" : "text-gray-900"}`} numberOfLines={1}>{task.title}</Text>
          <Text className="text-[10px] text-gray-400 mt-0.5 uppercase font-semibold">Task</Text>
          {task.due_date && (
            <Text className={`text-xs mt-0.5 ${struck ? "text-gray-300 line-through" : style.dateColor}`}>{taskBadgeLabel(task.due_date)}</Text>
          )}
        </View>
        <HomeCompleteButton struck={struck} onPress={onComplete} />
      </View>
    </TouchableOpacity>
  );
}

function ChecklistItemRow({
  title,
  parentTitle,
  dueDate,
  sourceType,
  onPress,
  onComplete,
  struck,
}: {
  title: string;
  parentTitle: string;
  dueDate: string;
  sourceType: "Project" | "Activity";
  onPress: () => void;
  onComplete: () => void;
  struck?: boolean;
}) {
  const style = tierStyle(dueDate);
  return (
    <TouchableOpacity onPress={onPress} className={`border rounded-xl p-3 mb-2 ${struck ? "bg-gray-50 border-gray-200" : style.bg}`}>
      <View className="flex-row items-center">
        <View className="flex-1 mr-2">
          <Text className={`text-sm font-semibold ${struck ? "text-gray-400 line-through" : "text-gray-900"}`} numberOfLines={1}>{title}</Text>
          <Text className={`text-xs mt-0.5 ${struck ? "text-gray-300 line-through" : "text-gray-500"}`} numberOfLines={1}>{parentTitle}</Text>
          <Text className="text-[10px] text-gray-400 mt-0.5 uppercase font-semibold">{sourceType}</Text>
          <Text className={`text-xs mt-0.5 ${struck ? "text-gray-300 line-through" : style.dateColor}`}>{taskBadgeLabel(dueDate)}</Text>
        </View>
        <HomeCompleteButton struck={struck} onPress={onComplete} />
      </View>
    </TouchableOpacity>
  );
}

const ADVISOR_PRIORITY_COLORS: Record<string, { bg: string; border: string; badge: string; badgeText: string }> = {
  urgent: { bg: "#FFF1F2", border: "#FCA5A5", badge: "#EF4444", badgeText: "white" },
  normal:  { bg: "#F0FDF4", border: "#86EFAC", badge: "#22C55E", badgeText: "white" },
  info:    { bg: "#EFF6FF", border: "#93C5FD", badge: "#3B82F6", badgeText: "white" },
};

const ACTION_TYPE_ICONS: Record<string, string> = {
  watering: "💧",
  pests: "🐛",
  garden: "🌱",
  tasks: "✅",
  harvest: "🥬",
};

function AdvisorRecCard({
  rec,
  onAccept,
  onDismiss,
  accepting,
  dismissing,
}: {
  rec: AdvisorRec;
  onAccept: () => void;
  onDismiss: () => void;
  accepting: boolean;
  dismissing: boolean;
}) {
  const colors = ADVISOR_PRIORITY_COLORS[rec.priority] ?? ADVISOR_PRIORITY_COLORS.normal;
  const icon = ACTION_TYPE_ICONS[rec.action_type] ?? "🌿";
  return (
    <View
      className="rounded-xl p-3 mb-2 border"
      style={{ backgroundColor: colors.bg, borderColor: colors.border }}
    >
      <View className="flex-row items-start gap-2 mb-2">
        <Text className="text-base mt-0.5">{icon}</Text>
        <View className="flex-1">
          <View className="flex-row items-center gap-2 mb-1">
            <View className="rounded-full px-2 py-0.5" style={{ backgroundColor: colors.badge }}>
              <Text className="text-xs font-bold" style={{ color: colors.badgeText }}>
                {rec.priority.toUpperCase()}
              </Text>
            </View>
            <Text className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
              {rec.action_label}
            </Text>
          </View>
          <Text className="text-sm text-gray-800 leading-5">{rec.recommendation}</Text>
        </View>
      </View>
      <View className="flex-row gap-2 mt-1">
        <TouchableOpacity
          onPress={onAccept}
          disabled={accepting || dismissing}
          className="flex-1 bg-green-600 rounded-lg py-2 items-center"
        >
          <Text className="text-white text-xs font-semibold">
            {accepting ? "Adding…" : "Accept → Tasks"}
          </Text>
        </TouchableOpacity>
        <TouchableOpacity
          onPress={onDismiss}
          disabled={accepting || dismissing}
          className="flex-1 bg-white border border-gray-200 rounded-lg py-2 items-center"
        >
          <Text className="text-gray-500 text-xs font-semibold">
            {dismissing ? "Dismissing…" : "Dismiss"}
          </Text>
        </TouchableOpacity>
      </View>
    </View>
  );
}

const WOW_COLORS: Record<string, string> = {
  idea: "#FBFCCF",
  project: "#EBFAFC",
  activity: "#FADCDF",
  goal: "#F5E7D3",
  task: "#F6EDFF",
};
const WOW_LABELS: Record<string, string> = {
  idea: "Idea", project: "Project", activity: "Activity", goal: "Goal", task: "Task",
};

function WowCard({ entry, onPress }: { entry: WowUpdate; onPress: () => void }) {
  return (
    <TouchableOpacity
      onPress={onPress}
      className="rounded-xl p-3 mb-2"
      style={{ backgroundColor: WOW_COLORS[entry.source_type] ?? "#f9fafb" }}
    >
      <View className="flex-row items-center justify-between mb-1">
        <Text className="text-xs font-bold text-gray-500 uppercase tracking-wide">
          {WOW_LABELS[entry.source_type]}
        </Text>
        <Text className="text-gray-400 text-sm">›</Text>
      </View>
      <Text className="text-sm font-semibold text-gray-900" numberOfLines={1}>{entry.title}</Text>
      <Text className="text-xs text-gray-600 mt-0.5" numberOfLines={2}>{entry.summary}</Text>
    </TouchableOpacity>
  );
}

function StatCard({ label, value, sub, color, bgColor, onPress }: {
  label: string; value: string; sub?: string; color: string; bgColor?: string; onPress?: () => void;
}) {
  const content = (
    <View className={`flex-1 rounded-xl px-3 py-2 ${color}`} style={bgColor ? { backgroundColor: bgColor } : undefined}>
      <Text className="text-lg font-bold text-gray-900">{value}</Text>
      <Text className="text-[11px] font-semibold text-gray-700 mt-0.5" numberOfLines={1}>{label}</Text>
      {sub && <Text className="text-[10px] text-gray-500 mt-0.5" numberOfLines={1}>{sub}</Text>}
    </View>
  );
  return onPress ? <TouchableOpacity className="flex-1" onPress={onPress}>{content}</TouchableOpacity> : content;
}

function SeasonScoreCard({ householdId }: { householdId: string | undefined }) {
  const { data: score } = useSeasonScore(householdId);
  if (!score) return null;
  const total = score.tasksThisMonth + score.projectsThisMonth;
  const lastTotal = score.tasksLastMonth + score.projectsLastMonth;
  if (total === 0 && lastTotal === 0) return null;

  const monthName = new Date().toLocaleDateString("en-US", { month: "long" });
  const emoji = score.delta > 0 ? "🔥" : score.delta < 0 ? "📉" : "➡️";
  const deltaText = score.delta > 0
    ? `+${score.delta} more than last month`
    : score.delta < 0
    ? `${score.delta} vs last month`
    : "Same as last month";

  return (
    <View className="rounded-xl p-4 mt-4 border border-amber-200" style={{ backgroundColor: "#FFFBEB" }}>
      <View className="flex-row items-center justify-between mb-2">
        <Text className="text-xs font-bold text-amber-700 uppercase tracking-wide">
          {emoji} {monthName} Score
        </Text>
        <Text className="text-xs text-amber-600 font-medium">{deltaText}</Text>
      </View>
      <View className="flex-row gap-4">
        <View className="flex-1 items-center bg-white rounded-xl py-3 border border-amber-100">
          <Text className="text-2xl font-bold text-amber-700">{score.tasksThisMonth}</Text>
          <Text className="text-xs text-gray-500 mt-0.5">Tasks done</Text>
          {score.tasksLastMonth > 0 && (
            <Text className="text-xs text-gray-400">{score.tasksLastMonth} last mo.</Text>
          )}
        </View>
        <View className="flex-1 items-center bg-white rounded-xl py-3 border border-amber-100">
          <Text className="text-2xl font-bold text-amber-700">{score.projectsThisMonth}</Text>
          <Text className="text-xs text-gray-500 mt-0.5">Projects done</Text>
          {score.projectsLastMonth > 0 && (
            <Text className="text-xs text-gray-400">{score.projectsLastMonth} last mo.</Text>
          )}
        </View>
        <View className="flex-1 items-center bg-white rounded-xl py-3 border border-amber-100">
          <Text className="text-2xl font-bold text-amber-700">{total}</Text>
          <Text className="text-xs text-gray-500 mt-0.5">Total wins</Text>
          {lastTotal > 0 && (
            <Text className="text-xs text-gray-400">{lastTotal} last mo.</Text>
          )}
        </View>
      </View>
    </View>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const { household, members } = useHouseholdStore();
  const { user } = useAuthStore();
  const currentMember = members.find((m) => m.user_id === user?.id);

  const { memberFilter: selectedMembers, toggleMember } = useFilterStore();
  const hideCompleted = useFilterStore((s) => s.hideCompleted["home"] ?? false);
  const toggleHideCompleted = useFilterStore((s) => s.toggleHideCompleted);
  const struckIds = useCompletedStore((s) => s.ids);

  const { data: projects, isLoading: loadingProjects } = useProjects(household?.id);
  const { data: tasks, isLoading: loadingTasks } = useRecurringTasks(household?.id);
  const { data: oneOffTasks = [] } = useTasks(household?.id);
  const { data: completedTasks = [] } = useCompletedTasks(household?.id);
  const { data: serviceRecords, refetch: refetchServices } = useServiceRecords(household?.id);
  const { data: allProjectTasks = [] } = useAllProjectTasks(household?.id);
  const { data: allTripTasks = [] } = useAllTripTasks(household?.id);
  const { data: trips = [] } = useTrips(household?.id);
  const { data: goals = [] } = useGoals(household?.id);

  // "What's new in Gifts since your last visit" pop-up. Evaluated once per
  // visit, the first time Home is focused with fresh gift data: it shows if
  // there's anything to report, otherwise it's marked done so a change that
  // arrives mid-visit doesn't pop up later (those still get Gifts-tab badges).
  const [homeFocused, setHomeFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setHomeFocused(true);
      return () => setHomeFocused(false);
    }, [])
  );
  const { data: gifts = [], dataUpdatedAt: giftsUpdatedAt } = useGifts(household?.id);
  const giftChanges = useGiftChanges(gifts, currentMember?.id);
  const giftSessionReady = useGiftSessionStore(
    (s) => !!currentMember && s.memberId === currentMember.id
  );
  const giftSessionStartedAt = useGiftSessionStore((s) => s.startedAt);
  const giftsFresh = giftSessionReady && giftsUpdatedAt >= giftSessionStartedAt;
  const giftPopupDismissed = useGiftSessionStore((s) => s.popupDismissed);
  const dismissGiftPopup = useGiftSessionStore((s) => s.dismissPopup);
  const hasGiftChanges = giftChanges.added.length + giftChanges.modified.length > 0;
  const giftPopupReady = homeFocused && giftsFresh && giftSessionReady && !giftPopupDismissed;
  useEffect(() => {
    if (giftPopupReady && !hasGiftChanges) dismissGiftPopup();
  }, [giftPopupReady, hasGiftChanges, dismissGiftPopup]);
  const showGiftPopup = giftPopupReady && hasGiftChanges;

  // Foster Puppy — when a current puppy is set, the Home pill opens the log
  // dialog directly instead of routing to the profile screen.
  const currentPuppy = useCurrentPuppy(household?.id);
  const [showPuppyLog, setShowPuppyLog] = useState(false);
  const { data: ideas = [] } = useIdeas(household?.id);
  const completeRecurring = useCompleteRecurringTask();
  const completeOneOff = useCompleteTask();
  const completeProjectChecklist = useCompleteProjectChecklistItem();
  const completeTripChecklist = useCompleteTripChecklistItem();
  const { data: wowUpdates = [] } = useWowUpdates(household?.id);
  const generateWow = useGenerateWow();
  const [generatingWow, setGeneratingWow] = useState(false);

  // Gardens due for watering (surfaced as a task-like card on Home)
  const { data: gardenAreas = [] } = useGardenAreas(household?.id);
  const { data: wateringLogs = [] } = useGardenWatering(household?.id);
  const { data: gardenWeather = [] } = useGardenWeatherLogs(household?.id);
  const logWatering = useLogWatering();
  const wateringDue = useMemo(() => {
    const todayW = todayISO();
    const rainDates = significantRainDates(gardenWeather);
    const hot = isHotRecently(gardenWeather, todayW);
    return gardenAreas
      .filter((a) => a.is_active !== false) // switched-off gardens fall silent
      .map((a) => {
        const dates = wateringLogs.filter((l) => (l as any).area_id === a.id).map((l) => l.water_date);
        return { area: a, status: computeWaterStatus(dates, rainDates, hot, todayW) };
      })
      .filter((x) => x.status.due);
  }, [gardenAreas, wateringLogs, gardenWeather]);

  // Garden Advisor
  const { data: advisorRecs = [] } = useGardenAdvisorRecs(household?.id);
  const generateAdvisor = useGenerateGardenAdvisor();
  const dismissRec = useDismissAdvisorRec();
  const acceptRec = useAcceptAdvisorRec();
  const [generatingAdvisor, setGeneratingAdvisor] = useState(false);
  const [advisorPending, setAdvisorPending] = useState<Record<string, "accepting" | "dismissing">>({});
  // Track which entries have been seen — dismissed on manual refresh if unchanged
  const [dismissedHashes, setDismissedHashes] = useState<Set<string>>(new Set());

  const wowEntryHash = (e: WowUpdate) =>
    `${e.source_type}:${e.source_id ?? ""}:${e.summary}`;

  // Ordered: idea → task → project → activity → goal
  const WOW_ORDER: Record<string, number> = { idea: 0, task: 1, project: 2, activity: 3, goal: 4 };

  // Resolve a WoW entry to the set of member IDs it belongs to. Returns null
  // if the owner can't be determined (shared/unassigned — show regardless).
  const wowEntryMemberIds = (e: WowUpdate): string[] | null => {
    if (e.source_type === "project" && e.source_id) {
      const p = (projects ?? []).find((x) => x.id === e.source_id);
      return (p?.project_owners ?? []).map((po: any) => po.member_id);
    }
    if (e.source_type === "activity" && e.source_id) {
      const t = trips.find((x) => x.id === e.source_id);
      const assigned = (t as any)?.assigned_to;
      if (!assigned || assigned === "all") return null;
      const m = members.find((x) => x.display_name === assigned);
      return m ? [m.id] : null;
    }
    if (e.source_type === "goal" && e.source_id) {
      const g = goals.find((x) => x.id === e.source_id);
      return g?.member_id ? [g.member_id] : null;
    }
    if (e.source_type === "idea" && e.source_id) {
      const i = ideas.find((x) => x.id === e.source_id);
      const m = i ? members.find((x) => x.user_id === (i as any).author_id) : null;
      return m ? [m.id] : null;
    }
    if (e.source_type === "task") {
      // Prefer source_id (newer WoW entries). Older entries saved
      // source_id: null, so fall back to title matching against active,
      // completed, and recurring task lists.
      const byId = e.source_id
        ? oneOffTasks.find((t) => t.id === e.source_id)
          ?? completedTasks.find((t) => t.id === e.source_id)
        : null;
      if (byId) return byId.assigned_member_id ? [byId.assigned_member_id] : [];
      const one = oneOffTasks.find((t) => t.title === e.title);
      if (one) return one.assigned_member_id ? [one.assigned_member_id] : [];
      const done = completedTasks.find((t) => t.title === e.title);
      if (done) return done.assigned_member_id ? [done.assigned_member_id] : [];
      const rec = (tasks ?? []).find((t) => t.title === e.title);
      if (rec) return rec.assigned_member_id ? [rec.assigned_member_id] : [];
      return null;
    }
    return null;
  };

  const wowMatchesFilter = (e: WowUpdate) => {
    if (selectedMembers.length === 0) return true;
    const ownerIds = wowEntryMemberIds(e);
    if (ownerIds === null) return true; // unresolved → show (includes "all"/family)
    if (ownerIds.length === 0) return selectedMembers.includes("__unassigned__");
    return ownerIds.some((id) => selectedMembers.includes(id));
  };

  const visibleWow = wowUpdates
    .filter((e) => !dismissedHashes.has(wowEntryHash(e)))
    .filter(wowMatchesFilter)
    .sort((a, b) => (WOW_ORDER[a.source_type] ?? 9) - (WOW_ORDER[b.source_type] ?? 9));

  const handleGenerateWow = async () => {
    if (!household) return;
    setGeneratingWow(true);
    try {
      // Mark everything currently shown as dismissed before regenerating
      const newDismissed = new Set(dismissedHashes);
      wowUpdates.forEach((e) => newDismissed.add(wowEntryHash(e)));
      setDismissedHashes(newDismissed);
      await generateWow(household.id);
    } catch (e: any) {
      showAlert("Error", e.message);
    } finally {
      setGeneratingWow(false);
    }
  };

  const handleGenerateAdvisor = async () => {
    if (!household) return;
    setGeneratingAdvisor(true);
    try {
      await generateAdvisor(household.id);
    } catch (e: any) {
      showAlert("Error", e.message);
    } finally {
      setGeneratingAdvisor(false);
    }
  };

  const handleAcceptRec = async (rec: AdvisorRec) => {
    setAdvisorPending((p) => ({ ...p, [rec.id]: "accepting" }));
    try {
      await acceptRec.mutateAsync(rec.id);
      // Navigate to the new-task form with the rec pre-filled:
      // Title = the short action label, Notes = the recommendation plus any
      // succession-planting detail (harvest recs carry this in `rec.details`).
      const notes = rec.details?.trim()
        ? `${rec.recommendation}\n\n${rec.details.trim()}`
        : rec.recommendation;
      router.push({
        pathname: "/(app)/(tasks)/new",
        params: { prefillTitle: rec.action_label, prefillNotes: notes },
      });
    } catch (e: any) {
      showAlert("Error", e.message);
    } finally {
      setAdvisorPending((p) => { const n = { ...p }; delete n[rec.id]; return n; });
    }
  };

  const handleDismissRec = async (recId: string) => {
    setAdvisorPending((p) => ({ ...p, [recId]: "dismissing" }));
    try {
      await dismissRec.mutateAsync(recId);
    } catch (e: any) {
      showAlert("Error", e.message);
    } finally {
      setAdvisorPending((p) => { const n = { ...p }; delete n[recId]; return n; });
    }
  };

  const handleWowPress = (entry: WowUpdate) => {
    if (entry.source_type === "project" && entry.source_id) {
      router.push(`/(app)/(projects)/${entry.source_id}?from=wow`);
    } else if (entry.source_type === "activity" && entry.source_id) {
      router.push(`/(app)/(activity)/${entry.source_id}?from=wow`);
    } else if (entry.source_tab === "ideas") {
      router.push("/(app)/(ideas)");
    } else if (entry.source_tab === "tasks") {
      router.push("/(app)/(tasks)");
    } else if (entry.source_tab === "goals") {
      router.push("/(app)/(goals)");
    }
  };

  // Realtime subscriptions — all members see changes instantly
  useHomeRealtime(household?.id);

  const [connectingReminderId, setConnectingReminderId] = useState<string | null>(null);

  const handleConnectToProject = async (reminderId: string, projectId: string) => {
    const { error } = await supabase
      .from("service_records")
      .update({ event_type: "project", event_id: projectId })
      .eq("id", reminderId);
    if (error) { showAlert("Error", error.message); return; }
    refetchServices();
    setConnectingReminderId(null);
  };

  const isLoading = loadingProjects || loadingTasks;
  const { refreshing, onRefresh } = useAppRefresh();

  // Member filter — empty array = no filter (show all); "__unassigned__" = unassigned; member IDs = those members
  const matchesMember = (memberId: string | null | undefined) => {
    if (selectedMembers.length === 0) return true; // no filter active
    if (memberId == null) return selectedMembers.includes("__unassigned__");
    return selectedMembers.includes(memberId);
  };

  // Projects
  const activeProjects = (projects ?? []).filter(
    (p) => p.status !== "completed" && p.status !== "finished"
  );
  const filteredProjects = activeProjects.filter((p) => {
    if (selectedMembers.length === 0) return true;
    const owners = (p.project_owners ?? []).map((po: any) => po.member_id);
    if (owners.length === 0) return selectedMembers.includes("__unassigned__");
    return owners.some((id: string) => selectedMembers.includes(id));
  });
  const overdueProjects = filteredProjects.filter(
    (p) => p.expected_date && isOverdue(p.expected_date)
  );
  const dueTodayProjects = filteredProjects.filter(
    (p) => p.expected_date && isDueToday(p.expected_date)
  );
  const dueTomorrowProjects = filteredProjects.filter(
    (p) => p.expected_date && isDueTomorrow(p.expected_date)
  );
  const dueSoonProjects = filteredProjects.filter(
    (p) =>
      p.expected_date &&
      !isOverdue(p.expected_date) &&
      !isDueToday(p.expected_date) &&
      !isDueTomorrow(p.expected_date) &&
      isDueSoon(p.expected_date, 14)
  );

  // Personal task visibility — only show is_personal=true to the assigned person
  const isVisible = (assignedMemberId: string | null | undefined, isPersonal: boolean | undefined) => {
    if (!isPersonal) return true;
    return assignedMemberId === currentMember?.id;
  };

  // ── Build unified, time-sorted item lists per tier ──
  // Each item becomes a tagged union so we can render the right component.
  type HomeItem =
    | { kind: "recurring"; data: RecurringTask }
    | { kind: "oneoff"; data: Task }
    | { kind: "project"; data: ProjectTask }
    | { kind: "trip"; data: TripTask }
    | { kind: "projectCard"; data: ProjectWithOwners }
    | { kind: "watering"; data: { area: GardenArea; status: WaterStatus } };

  const getItemTime = (item: HomeItem): number => {
    switch (item.kind) {
      case "recurring": return parseTimeToMinutes((item.data as any).time_of_day);
      case "oneoff": return parseTimeToMinutes((item.data as any).due_time);
      case "project": return parseTimeToMinutes((item.data as any).due_time);
      case "trip": return parseTimeToMinutes((item.data as any).due_time);
      case "projectCard": return parseTimeToMinutes(null);
      case "watering": return parseTimeToMinutes(null);
    }
  };

  // YYYY-MM-DD comparable string. Empty string sorts before any real date,
  // which is fine — items without a due date shouldn't reach these buckets.
  const getItemDate = (item: HomeItem): string => {
    switch (item.kind) {
      case "recurring": return (item.data as any).next_due_date ?? "";
      case "oneoff": return (item.data as any).due_date ?? "";
      case "project": return (item.data as any).due_date ?? "";
      case "trip": return (item.data as any).due_date ?? "";
      case "projectCard": return (item.data as any).expected_date ?? "";
      case "watering": return item.data.status.nextDue ?? todayISO();
    }
  };

  // Sort by due date (earliest first), then by time within the same date.
  // parseTimeToMinutes returns -1 for items with no time, so they bubble
  // to the top of their date group as Michelle requested.
  const sortItems = (a: HomeItem, b: HomeItem) => {
    const da = getItemDate(a);
    const db = getItemDate(b);
    if (da !== db) return da < db ? -1 : 1;
    return getItemTime(a) - getItemTime(b);
  };

  // When "Crossed-off items are invisible" is on, drop items the user just
  // checked off (tracked in completedStore) from the Home dashboard.
  const showItem = (id: string) => !(hideCompleted && struckIds[id]);
  const filteredRecurring = (tasks ?? []).filter((t) => showItem(t.id) && isVisible(t.assigned_member_id, t.is_personal) && matchesMember(t.assigned_member_id));
  const filteredOneOff = oneOffTasks.filter((t) => showItem(t.id) && isVisible(t.assigned_member_id, t.is_personal) && matchesMember(t.assigned_member_id));
  const filteredProjectTasks = allProjectTasks.filter((t) => showItem(t.id) && t.due_date && isVisible(t.assigned_member_id, (t as any).is_personal) && matchesMember(t.assigned_member_id));
  const filteredTripTasks = allTripTasks.filter((t) => showItem(t.id) && t.due_date && matchesMember(t.assigned_member_id));

  function buildTierItems(
    recurringFilter: (t: RecurringTask) => boolean,
    oneOffFilter: (t: Task) => boolean,
    projectTaskFilter: (t: ProjectTask) => boolean,
    tripTaskFilter: (t: TripTask) => boolean,
  ): HomeItem[] {
    const items: HomeItem[] = [];
    filteredRecurring.filter(recurringFilter).forEach((t) => items.push({ kind: "recurring", data: t }));
    filteredOneOff.filter(oneOffFilter).forEach((t) => items.push({ kind: "oneoff", data: t }));
    filteredProjectTasks.filter(projectTaskFilter).forEach((t) => items.push({ kind: "project", data: t }));
    filteredTripTasks.filter(tripTaskFilter).forEach((t) => items.push({ kind: "trip", data: t }));
    return items.sort(sortItems);
  }

  // Gardens due for watering flow into the task tiers: overdue by 1+ days →
  // Needs Attention, due today → Due Today.
  const wateringItems: HomeItem[] = wateringDue.map(({ area, status }) => ({ kind: "watering", data: { area, status } }));
  const overdueWatering = wateringItems.filter((w) => w.kind === "watering" && w.data.status.daysOverdue > 0);
  const dueTodayWatering = wateringItems.filter((w) => w.kind === "watering" && w.data.status.daysOverdue === 0);

  const overdueItems = [
    ...overdueProjects.map((p): HomeItem => ({ kind: "projectCard", data: p })),
    ...overdueWatering,
    ...buildTierItems(
      (t) => isOverdue(t.next_due_date),
      (t) => !!t.due_date && isOverdue(t.due_date),
      (t) => isOverdue(t.due_date!),
      (t) => isOverdue(t.due_date!),
    ),
  ].sort(sortItems);

  const dueTodayItems = [
    ...dueTodayProjects.map((p): HomeItem => ({ kind: "projectCard", data: p })),
    ...dueTodayWatering,
    ...buildTierItems(
      (t) => isDueToday(t.next_due_date),
      (t) => !!t.due_date && isDueToday(t.due_date),
      (t) => isDueToday(t.due_date!),
      (t) => isDueToday(t.due_date!),
    ),
  ].sort(sortItems);

  const dueTomorrowItems = [
    ...dueTomorrowProjects.map((p): HomeItem => ({ kind: "projectCard", data: p })),
    ...buildTierItems(
      (t) => isDueTomorrow(t.next_due_date),
      (t) => !!t.due_date && isDueTomorrow(t.due_date),
      (t) => isDueTomorrow(t.due_date!),
      (t) => isDueTomorrow(t.due_date!),
    ),
  ].sort(sortItems);

  const dueSoonItems = [
    ...dueSoonProjects.map((p): HomeItem => ({ kind: "projectCard", data: p })),
    ...buildTierItems(
      (t) => !isOverdue(t.next_due_date) && !isDueToday(t.next_due_date) && !isDueTomorrow(t.next_due_date) && isDueSoon(t.next_due_date, 7),
      (t) => !!t.due_date && !isOverdue(t.due_date) && !isDueToday(t.due_date) && !isDueTomorrow(t.due_date) && isDueSoon(t.due_date, 7),
      (t) => !isOverdue(t.due_date!) && !isDueToday(t.due_date!) && !isDueTomorrow(t.due_date!) && isDueSoon(t.due_date!, 7),
      (t) => !isOverdue(t.due_date!) && !isDueToday(t.due_date!) && !isDueTomorrow(t.due_date!) && isDueSoon(t.due_date!, 7),
    ),
  ].sort(sortItems);

  // Stats — year-to-date spend (Jan 1 of current year)
  const totalAlerts = overdueItems.length;
  const thisYearStart = new Date(new Date().getFullYear(), 0, 1);
  const yearlySpend = (serviceRecords ?? [])
    .filter((r) => new Date(r.service_date) >= thisYearStart)
    .reduce((sum, r) => sum + r.cost_cents, 0);

  // Upcoming service reminders — records with frequency that are coming due within 60 days
  const now = new Date();
  const upcomingServiceReminders = (serviceRecords ?? [])
    .filter((r) => {
      if (!r.frequency) return false;
      if (r.event_type === "project" && r.event_id) return false; // connected to a project — shown there instead
      const days = r.frequency === "monthly" ? 30 : r.frequency === "quarterly" ? 90 : r.frequency === "bi-annually" ? 180 : 365;
      const nextDue = new Date(new Date(r.service_date).getTime() + days * 86400000);
      const daysUntil = Math.ceil((nextDue.getTime() - now.getTime()) / 86400000);
      return daysUntil <= 60 && daysUntil >= -14; // show within 60 days or up to 2 weeks overdue
    })
    .map((r) => {
      const days = r.frequency === "monthly" ? 30 : r.frequency === "quarterly" ? 90 : r.frequency === "bi-annually" ? 180 : 365;
      const nextDue = new Date(new Date(r.service_date).getTime() + days * 86400000);
      return { ...r, nextDue };
    })
    .sort((a, b) => a.nextDue.getTime() - b.nextDue.getTime());

  // Tapping Done crosses the item off (struck-through); tapping again reverses.
  const handleCompleteRecurring = async (task: RecurringTask) => {
    if (struckIds[task.id]) { await runUncomplete(task.id); return; }
    await notificationSuccess();
    if (!currentMember) return;
    try {
      await completeRecurring.mutateAsync({ task, completedBy: currentMember.id });
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleCompleteOneOff = async (task: Task) => {
    if (struckIds[task.id]) { await runUncomplete(task.id); return; }
    await notificationSuccess();
    try {
      await completeOneOff.mutateAsync({ id: task.id, householdId: household!.id });
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleWaterGarden = async (areaId: string) => {
    if (!household) return;
    await notificationSuccess();
    try {
      await logWatering.mutateAsync({
        householdId: household.id, areaIds: [areaId], water_date: todayISO(),
        method: "hand", duration_min: null, amount_gal: null, notes: null,
      });
    } catch (e: any) {
      showAlert("Couldn't log watering", e.message ?? "Please try again.");
    }
  };

  const handleCompleteProjectTask = async (task: ProjectTask) => {
    if (struckIds[task.id]) { await runUncomplete(task.id); return; }
    await notificationSuccess();
    if (!currentMember) return;
    try {
      await completeProjectChecklist.mutateAsync({ task, completedByMemberId: currentMember.id });
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleCompleteTripTask = async (task: TripTask) => {
    if (struckIds[task.id]) { await runUncomplete(task.id); return; }
    await notificationSuccess();
    if (!currentMember) return;
    try {
      await completeTripChecklist.mutateAsync({ task, completedByMemberId: currentMember.id });
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const hasAlerts = overdueItems.length > 0;
  const hasDueToday = dueTodayItems.length > 0;
  const hasDueTomorrow = dueTomorrowItems.length > 0;
  const hasUpcoming = dueSoonItems.length > 0;

  // Collapsible state for the four due-date buckets. Default collapsed so
  // the Home screen stays tidy; user taps the chevron to expand.
  const [expandedSections, setExpandedSections] = useState<Record<string, boolean>>({
    overdue: false,
    today: false,
    tomorrow: false,
    soon: false,
  });
  const toggleSection = (key: string) =>
    setExpandedSections((s) => ({ ...s, [key]: !s[key] }));

  const renderHomeItem = (item: HomeItem, index: number) => {
    switch (item.kind) {
      case "projectCard": {
        const p = item.data;
        const isOD = p.expected_date && isOverdue(p.expected_date);
        return isOD ? (
          <OverdueProjectCard key={`pc-${p.id}`} project={p} onPress={() => router.push(`/(app)/(projects)/${p.id}`)} />
        ) : (
          <DueSoonProjectCard key={`pc-${p.id}`} project={p} onPress={() => router.push(`/(app)/(projects)/${p.id}`)} />
        );
      }
      case "recurring": {
        const t = item.data;
        return (
          <RecurringTaskRow
            key={`rt-${t.id}-${index}`}
            task={t}
            struck={!!struckIds[t.id]}
            onPress={() => router.push(`/(app)/(tasks)?openTaskId=${t.id}`)}
            onComplete={() => handleCompleteRecurring(t)}
          />
        );
      }
      case "oneoff": {
        const t = item.data;
        return (
          <OneOffTaskRow
            key={`oo-${t.id}-${index}`}
            task={t}
            struck={!!struckIds[t.id]}
            onPress={() => router.push(`/(app)/(tasks)?openStandaloneId=${t.id}`)}
            onComplete={() => handleCompleteOneOff(t)}
          />
        );
      }
      case "project": {
        const t = item.data;
        return (
          <ChecklistItemRow
            key={`pt-${t.id}-${index}`}
            title={t.title}
            parentTitle={(t as any).project_title ?? "Project"}
            dueDate={t.due_date!}
            sourceType="Project"
            struck={!!struckIds[t.id]}
            onPress={() => router.push(`/(app)/(projects)/${t.project_id}`)}
            onComplete={() => handleCompleteProjectTask(t)}
          />
        );
      }
      case "trip": {
        const t = item.data;
        return (
          <ChecklistItemRow
            key={`tt-${t.id}-${index}`}
            title={t.title}
            parentTitle={(t as any).trip_title ?? "Trip"}
            dueDate={t.due_date!}
            sourceType="Activity"
            struck={!!struckIds[t.id]}
            onPress={() => router.push(`/(app)/(activity)/${t.trip_id}`)}
            onComplete={() => handleCompleteTripTask(t)}
          />
        );
      }
      case "watering": {
        const { area, status } = item.data;
        const overdue = status.daysOverdue > 0;
        return (
          <TouchableOpacity
            key={`water-${area.id}-${index}`}
            onPress={() => router.push("/(app)/(garden)/watering")}
            className={`border rounded-xl p-3 mb-2 ${overdue ? "bg-red-50 border-red-200" : "bg-sky-50 border-sky-200"}`}
          >
            <View className="flex-row items-center">
              <View className="flex-1 mr-2">
                <Text className="text-sm font-semibold text-gray-900" numberOfLines={1}>💧 Water {area.name}</Text>
                <Text className="text-[10px] text-gray-400 mt-0.5 uppercase font-semibold">Garden</Text>
                <Text className={`text-xs mt-0.5 ${overdue ? "text-red-600" : "text-sky-700"}`}>
                  {status.lastWatered === null ? "Never watered"
                    : overdue ? `Overdue ${status.daysOverdue}d · every ${status.intervalDays}d`
                    : `Due today · every ${status.intervalDays}d`}
                </Text>
              </View>
              <TouchableOpacity
                onPress={(e) => { e.stopPropagation(); handleWaterGarden(area.id); }}
                className="bg-blue-600 rounded-lg px-3 py-1.5"
              >
                <Text className="text-white text-xs font-semibold">Watered</Text>
              </TouchableOpacity>
            </View>
          </TouchableOpacity>
        );
      }
    }
  };

  return (
    <SafeAreaView className="flex-1 bg-[#E4F2E4]" edges={["top"]}>
      <ScrollView
        contentContainerClassName="px-4 pb-8"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {/* App header */}
        <AppHeader />

        {/* Greeting */}
        <View className="pb-2">
          <Text className="text-lg font-semibold text-gray-800">
            {greeting()}{currentMember ? `, ${currentMember.display_name.split(" ")[0]}` : ""}
          </Text>
          {household && (
            <Text className="text-sm text-gray-500 mt-0.5">{household.name}</Text>
          )}
        </View>

        {/* Member Filter */}
        <View className="flex-row flex-wrap gap-2 mb-1">
          <TouchableOpacity
            onPress={() => toggleMember("__unassigned__")}
            className={`px-3 py-1 rounded-full border ${selectedMembers.includes("__unassigned__") ? "bg-gray-700 border-gray-700" : "bg-white border-gray-300"}`}
          >
            <Text className={`text-xs font-semibold ${selectedMembers.includes("__unassigned__") ? "text-white" : "text-gray-600"}`}>All</Text>
          </TouchableOpacity>
          {members.map((m) => {
            const active = selectedMembers.includes(m.id);
            return (
              <TouchableOpacity
                key={m.id}
                onPress={() => toggleMember(m.id)}
                className={`px-3 py-1 rounded-full border ${active ? "bg-blue-600 border-blue-600" : "bg-white border-gray-300"}`}
              >
                <Text className={`text-xs font-semibold ${active ? "text-white" : "text-gray-600"}`}>{m.display_name}</Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {/* Crossed-off visibility toggle */}
        <View className="flex-row mt-2">
          <TouchableOpacity
            onPress={() => toggleHideCompleted("home")}
            className={`px-3 py-1 rounded-full border flex-row items-center ${hideCompleted ? "bg-gray-700 border-gray-700" : "bg-white border-gray-300"}`}
          >
            <Text className={`text-xs font-semibold ${hideCompleted ? "text-white" : "text-gray-600"}`}>
              {hideCompleted ? "✓ " : ""}Crossed-off items are invisible
            </Text>
          </TouchableOpacity>
        </View>

        {/* Stats Row */}
        <View className="flex-row gap-2 mt-3">
          <StatCard
            label="Active Projects"
            value={String(activeProjects.length)}
            color=""
            bgColor="#1BC9E0"
            onPress={() => router.push("/(app)/(projects)")}
          />
          <StatCard
            label="Overdue"
            value={String(totalAlerts)}
            sub={totalAlerts > 0 ? "needs attention" : "all clear"}
            color=""
            bgColor={totalAlerts > 0 ? "#F05665" : "#ABF7AD"}
            onPress={() => router.push("/(app)/(tasks)")}
          />
          <StatCard
            label={`Spent ${new Date().getFullYear()}`}
            value={centsToDisplay(yearlySpend, true)}
            color=""
            bgColor="#FA9B75"
            onPress={() => router.push("/(app)/(services)")}
          />
        </View>

        {/* Quick-link buttons (Goals + Garden — moved off the tab bar) */}
        <View className="flex-row gap-2 mt-2">
          <TouchableOpacity
            onPress={() => router.push("/(app)/(goals)")}
            className="flex-1 flex-row items-center justify-center gap-1.5 px-3 py-1.5 rounded-full border border-gray-300 bg-white"
          >
            <Text style={{ fontSize: 14 }}>🎯</Text>
            <Text className="text-xs font-semibold text-gray-700">Goals</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={() => router.push("/(app)/(garden)")}
            className="flex-1 flex-row items-center justify-center gap-1.5 px-3 py-1.5 rounded-full border border-gray-300 bg-white"
          >
            <Text style={{ fontSize: 14 }}>🌱</Text>
            <Text className="text-xs font-semibold text-gray-700">Garden</Text>
          </TouchableOpacity>
        </View>

        {/* Foster Puppy — one tap to the potty log when a puppy is current */}
        <View className="flex-row gap-2 mt-2">
          <TouchableOpacity
            onPress={() =>
              currentPuppy ? setShowPuppyLog(true) : router.push("/(app)/(foster)")
            }
            className={`flex-1 flex-row items-center justify-center gap-1.5 px-3 py-1.5 rounded-full border ${
              currentPuppy ? "border-amber-300 bg-amber-50" : "border-gray-300 bg-white"
            }`}
          >
            <Text style={{ fontSize: 14 }}>🐶</Text>
            <Text
              className={`text-xs font-semibold ${
                currentPuppy ? "text-amber-800" : "text-gray-700"
              }`}
            >
              {currentPuppy ? `Puppy Behavior Log · ${currentPuppy.name}` : "Foster Puppy"}
            </Text>
          </TouchableOpacity>
        </View>

        {/* Weekly Business Review (Monday 4pm PT snapshot) */}
        <WeeklyBusinessReview />

        {/* Needs Attention (Overdue) */}
        {hasAlerts && (
          <CollapsibleSection
            title="Needs Attention"
            count={totalAlerts}
            expanded={expandedSections.overdue}
            onToggle={() => toggleSection("overdue")}
          >
            {overdueItems.map(renderHomeItem)}
          </CollapsibleSection>
        )}

        {/* Due Today */}
        {hasDueToday && (
          <CollapsibleSection
            title="Due Today"
            count={dueTodayItems.length}
            expanded={expandedSections.today}
            onToggle={() => toggleSection("today")}
          >
            {dueTodayItems.map(renderHomeItem)}
          </CollapsibleSection>
        )}

        {/* Due Tomorrow */}
        {hasDueTomorrow && (
          <CollapsibleSection
            title="Due Tomorrow"
            count={dueTomorrowItems.length}
            expanded={expandedSections.tomorrow}
            onToggle={() => toggleSection("tomorrow")}
          >
            {dueTomorrowItems.map(renderHomeItem)}
          </CollapsibleSection>
        )}

        {/* Coming Up (Due Soon) */}
        {hasUpcoming && (
          <CollapsibleSection
            title="Coming Up"
            count={dueSoonItems.length}
            expanded={expandedSections.soon}
            onToggle={() => toggleSection("soon")}
          >
            {dueSoonItems.map(renderHomeItem)}
          </CollapsibleSection>
        )}

        {/* WoW Updates */}
        <View className="flex-row items-center justify-between mt-4 mb-1">
          <SectionHeader title="WoW Updates" count={visibleWow.length} raw />
          <TouchableOpacity
            onPress={handleGenerateWow}
            disabled={generatingWow}
            className="px-3 py-1 rounded-full bg-white/60 border border-gray-200"
          >
            <Text className="text-xs font-semibold text-gray-500">
              {generatingWow ? "Generating…" : "↻ Refresh"}
            </Text>
          </TouchableOpacity>
        </View>
        {visibleWow.length === 0 ? (
          <View className="rounded-xl p-4 mb-2 items-center bg-white/50 border border-gray-100">
            <Text className="text-sm text-gray-400">No updates yet for this week.</Text>
            <Text className="text-xs text-gray-300 mt-1">Tap ↻ Refresh to generate.</Text>
          </View>
        ) : (
          visibleWow.map((entry) => (
            <WowCard key={entry.id} entry={entry} onPress={() => handleWowPress(entry)} />
          ))
        )}

        {/* Garden Today — AI Advisor */}
        <View className="flex-row items-center justify-between mt-4 mb-1">
          <SectionHeader title="Garden Today" count={advisorRecs.length} raw />
          <TouchableOpacity
            onPress={handleGenerateAdvisor}
            disabled={generatingAdvisor}
            className="px-3 py-1 rounded-full bg-white/60 border border-gray-200"
          >
            <Text className="text-xs font-semibold text-gray-500">
              {generatingAdvisor ? "Thinking…" : "↻ Refresh"}
            </Text>
          </TouchableOpacity>
        </View>
        {advisorRecs.length === 0 ? (
          <View className="rounded-xl p-4 mb-2 items-center bg-white/50 border border-gray-100">
            <Text className="text-sm text-gray-400">No garden advice yet for today.</Text>
            <Text className="text-xs text-gray-300 mt-1">Tap ↻ Refresh to generate.</Text>
          </View>
        ) : (
          advisorRecs.map((rec) => (
            <AdvisorRecCard
              key={rec.id}
              rec={rec}
              onAccept={() => handleAcceptRec(rec)}
              onDismiss={() => handleDismissRec(rec.id)}
              accepting={advisorPending[rec.id] === "accepting"}
              dismissing={advisorPending[rec.id] === "dismissing"}
            />
          ))
        )}

        {/* Season Score */}
        <SeasonScoreCard householdId={household?.id} />

        {/* All clear banner */}
        {!hasAlerts && !hasUpcoming && (activeProjects.length > 0 || (tasks ?? []).length > 0) && (
          <View className="bg-green-50 border border-green-200 rounded-xl p-4 mt-4 items-center">
            <Text className="text-2xl mb-1">✓</Text>
            <Text className="text-sm font-semibold text-green-800">All caught up!</Text>
            <Text className="text-xs text-green-600 mt-0.5">No overdue or upcoming items</Text>
          </View>
        )}

        {/* Upcoming Service Reminders */}
        {upcomingServiceReminders.length > 0 && (
          <>
            <SectionHeader
              title="Service Reminders"
              onSeeAll={() => router.push("/(app)/(services)")}
            />
            {upcomingServiceReminders.map((r) => {
              const daysUntil = Math.ceil((r.nextDue.getTime() - now.getTime()) / 86400000);
              const isOverdueService = daysUntil < 0;
              return (
                <View
                  key={r.id}
                  className={`rounded-xl p-3 mb-2 border ${isOverdueService ? "bg-red-50 border-red-200" : "bg-amber-50 border-amber-200"}`}
                >
                  <View className="flex-row items-start justify-between mb-2">
                    <View className="flex-1 mr-2">
                      <Text className="text-sm font-semibold text-gray-900" numberOfLines={1}>
                        {r.vendor_name}
                      </Text>
                      <Text className="text-xs text-gray-500 mt-0.5">
                        {r.service_type} · {isOverdueService ? `${Math.abs(daysUntil)}d overdue` : daysUntil === 0 ? "Due today" : `Due in ${daysUntil}d`}
                      </Text>
                    </View>
                    <Text className="text-xs text-gray-400">{formatDateShort(r.nextDue.toISOString().slice(0, 10))}</Text>
                  </View>
                  <View className="flex-row gap-2 flex-wrap">
                    <TouchableOpacity
                      onPress={() => setConnectingReminderId(r.id)}
                      className="bg-indigo-600 rounded-lg px-3 py-1.5"
                    >
                      <Text className="text-white text-xs font-semibold">Connect to Project</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      onPress={() => router.push(`/(app)/(projects)/new?title=${encodeURIComponent(r.vendor_name + " — " + r.service_type)}`)}
                      className="bg-blue-600 rounded-lg px-3 py-1.5"
                    >
                      <Text className="text-white text-xs font-semibold">+ Create Project</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              );
            })}
          </>
        )}

        {/* Settings */}
        <TouchableOpacity
          onPress={() => router.push("/(app)/settings")}
          className="flex-row items-center justify-center mt-6 mb-2 py-3 gap-2"
        >
          <Text className="text-base">⚙️</Text>
          <Text className="text-sm text-gray-400 font-medium">Settings</Text>
        </TouchableOpacity>
      </ScrollView>

      {/* Connect Service Reminder to Project Modal */}
      <Modal
        visible={!!connectingReminderId}
        animationType="slide"
        presentationStyle="formSheet"
        onRequestClose={() => setConnectingReminderId(null)}
      >
        <SafeAreaView className="flex-1 bg-gray-50" edges={["top"]}>
          <View className="flex-row items-center px-4 py-3 border-b border-gray-100 bg-white">
            <Text className="flex-1 text-base font-semibold text-gray-900">Connect to Project</Text>
            <TouchableOpacity onPress={() => setConnectingReminderId(null)}>
              <Text className="text-blue-600 text-sm font-medium">Cancel</Text>
            </TouchableOpacity>
          </View>
          <Text className="text-xs text-gray-400 px-4 pt-3 pb-1">
            Select a project to link this service reminder to. They will share the same record for reporting.
          </Text>
          <ScrollView>
            {activeProjects.length === 0 && (
              <Text className="text-sm text-gray-400 text-center py-8">No active projects found.</Text>
            )}
            {activeProjects.map((p) => (
              <TouchableOpacity
                key={p.id}
                onPress={() => connectingReminderId && handleConnectToProject(connectingReminderId, p.id)}
                className="flex-row items-center justify-between px-4 py-4 bg-white border-b border-gray-100"
              >
                <View className="flex-1 mr-3">
                  <Text className="text-sm font-medium text-gray-900" numberOfLines={1}>{p.title}</Text>
                  {p.category && <Text className="text-xs text-gray-400 mt-0.5">{p.category}</Text>}
                </View>
                <Text className="text-gray-400 text-base">→</Text>
              </TouchableOpacity>
            ))}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Gift list updates since last visit */}
      <GiftChangesModal
        visible={showGiftPopup}
        added={giftChanges.added}
        modified={giftChanges.modified}
        members={members}
        onClose={dismissGiftPopup}
      />

      {/* Foster Puppy log dialog */}
      {currentPuppy && (
        <PuppyLogModal
          visible={showPuppyLog}
          puppy={currentPuppy}
          onClose={() => setShowPuppyLog(false)}
        />
      )}
    </SafeAreaView>
  );
}
