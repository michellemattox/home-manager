import React, { useState, useEffect, useRef } from "react";
import { useAutoSave } from "@/hooks/useAutoSave";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
} from "react-native";
import { showAlert, showConfirm } from "@/lib/alert";
import { useLocalSearchParams, useRouter } from "expo-router";
import { useNavStore } from "@/stores/navStore";
import { dismissToTab } from "@/utils/tabNav";
import { SafeAreaView } from "react-native-safe-area-context";
import { impactLight } from "@/lib/haptics";
import {
  useTrip,
  useCreateTripTask,
  useUpdateTripTask,
  useCompleteTripChecklistItem,
  useDeleteTripTask,
  useUpdateTrip,
  useDeleteTrip,
  useAddTripUpdate,
  useEditTripUpdate,
} from "@/hooks/useTrips";
import {
  useCompletedChecklistItems,
  useDeleteCompletedChecklistItem,
  useUncompleteChecklistItem,
} from "@/hooks/useChecklistItems";
import { usePackingTemplates } from "@/hooks/usePackingTemplates";
import { useHouseholdStore } from "@/stores/householdStore";
import { useAuthStore } from "@/stores/authStore";
import { supabase } from "@/lib/supabase";
import { Card } from "@/components/ui/Card";
import { Input } from "@/components/ui/Input";
import { Button } from "@/components/ui/Button";
import { DateInput } from "@/components/ui/DateInput";
import { MemberAvatar } from "@/components/ui/MemberAvatar";
import { formatDateShort, formatDateTime } from "@/utils/dateUtils";
import { RichTextViewer } from "@/components/ui/RichTextViewer";
import { RichTextEditor, plainTextToHtml } from "@/components/ui/RichTextEditor";
import type { TripTask } from "@/types/app.types";

// ─── Add Item Modal ───────────────────────────────────────────────────────────

function AddItemModal({
  visible,
  checklistName,
  members,
  onAdd,
  onClose,
}: {
  visible: boolean;
  checklistName: string;
  members: { id: string; display_name: string; color_hex: string }[];
  onAdd: (title: string, assignedMemberId: string | null, dueDate: string | null) => void;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [assignedId, setAssignedId] = useState<string | null>(null);
  const [dueDate, setDueDate] = useState("");

  const reset = () => {
    setTitle("");
    setAssignedId(null);
    setDueDate("");
  };

  const handleAdd = () => {
    if (!title.trim()) return;
    onAdd(title.trim(), assignedId, dueDate || null);
    reset();
  };

  const handleClose = () => {
    reset();
    onClose();
  };

  return (
    <Modal visible={visible} animationType="slide" presentationStyle="pageSheet" onRequestClose={handleClose}>
      <SafeAreaView className="flex-1 bg-gray-50">
        <View className="flex-row items-center px-4 py-3 border-b border-gray-100 bg-white">
          <TouchableOpacity onPress={handleClose} className="mr-4">
            <Text className="text-blue-600 text-base">Cancel</Text>
          </TouchableOpacity>
          <Text className="flex-1 text-base font-semibold text-gray-900">
            Add to "{checklistName}"
          </Text>
          <TouchableOpacity onPress={handleAdd} disabled={!title.trim()}>
            <Text className={`text-base font-semibold ${title.trim() ? "text-blue-600" : "text-gray-300"}`}>
              Add
            </Text>
          </TouchableOpacity>
        </View>
        <ScrollView contentContainerClassName="px-4 py-4" keyboardShouldPersistTaps="handled">
          <Input
            label="Task"
            value={title}
            onChangeText={setTitle}
            placeholder="e.g. Pack sunscreen"
            autoFocus
          />

          <Text className="text-sm font-medium text-gray-700 mb-2">Assign to (optional)</Text>
          <View className="flex-row flex-wrap gap-2 mb-4">
            {members.map((m) => (
              <TouchableOpacity
                key={m.id}
                onPress={() => setAssignedId(assignedId === m.id ? null : m.id)}
                className={`flex-row items-center gap-2 px-3 py-1.5 rounded-full border ${
                  assignedId === m.id ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                }`}
              >
                <MemberAvatar member={m as any} size="sm" />
                <Text className={`text-sm font-medium ${assignedId === m.id ? "text-white" : "text-gray-700"}`}>
                  {m.display_name.split(" ")[0]}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <DateInput
            preferToday
            label="Due Date (optional)"
            value={dueDate}
            onChange={setDueDate}
          />
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

// ─── Task Row ─────────────────────────────────────────────────────────────────

function TaskRow({
  task,
  members,
  onComplete,
  onEdit,
  onDelete,
  onMoveToChecklist,
  showMoveButton,
}: {
  task: TripTask;
  members: { id: string; display_name: string; color_hex: string }[];
  onComplete: () => void;
  onEdit: () => void;
  onDelete: () => void;
  onMoveToChecklist: () => void;
  showMoveButton: boolean;
}) {
  const assignedMember = task.assigned_member_id
    ? members.find((m) => m.id === task.assigned_member_id)
    : null;

  return (
    <TouchableOpacity onPress={onEdit} className="flex-row items-center py-1.5 border-b border-gray-100">
      <TouchableOpacity
        onPress={(e) => { e.stopPropagation(); onComplete(); }}
        className="w-4 h-4 rounded border-2 border-gray-300 mr-2 items-center justify-center flex-shrink-0"
      />
      <View className="flex-1 min-w-0">
        <Text className="text-xs text-gray-800" numberOfLines={1}>{task.title}</Text>
        {(assignedMember || task.due_date) && (
          <Text className="text-xs text-gray-400 mt-0.5">
            {[assignedMember?.display_name.split(" ")[0], task.due_date ? formatDateShort(task.due_date) : null]
              .filter(Boolean).join(" · ")}
          </Text>
        )}
      </View>
      <View className="flex-row items-center gap-1 ml-1">
        {showMoveButton && (
          <TouchableOpacity
            onPress={(e) => { e.stopPropagation(); onMoveToChecklist(); }}
            className="bg-blue-50 rounded px-1.5 py-1"
          >
            <Text className="text-blue-500 text-xs font-medium">Move</Text>
          </TouchableOpacity>
        )}
        <TouchableOpacity onPress={(e) => { e.stopPropagation(); onDelete(); }} className="px-1 py-0.5">
          <Text className="text-gray-300 text-base leading-none">×</Text>
        </TouchableOpacity>
      </View>
    </TouchableOpacity>
  );
}

// ─── Main Screen ──────────────────────────────────────────────────────────────

export default function TripDetailScreen() {
  const { id, from } = useLocalSearchParams<{ id: string; from?: string }>();
  const router = useRouter();
  const fromWow = from === "wow";
  const lastTabRoute = useNavStore((s) => s.lastTabRoute);
  const handleBack = () => dismissToTab(lastTabRoute);
  const { data: trip, refetch } = useTrip(id);
  const { household, members } = useHouseholdStore();
  const { user } = useAuthStore();
  const currentMember = members.find((m) => m.user_id === user?.id);
  const { data: packingTemplates = [] } = usePackingTemplates(household?.id);

  const createTask = useCreateTripTask();
  const updateTask = useUpdateTripTask();
  const completeTask = useCompleteTripChecklistItem();
  const deleteTask = useDeleteTripTask();
  const updateTrip = useUpdateTrip();
  const deleteTrip = useDeleteTrip();
  const deleteCompleted = useDeleteCompletedChecklistItem();
  const uncompleteItem = useUncompleteChecklistItem();
  const addUpdate = useAddTripUpdate();
  const editUpdate = useEditTripUpdate();

  // Updates state
  const [showUpdateModal, setShowUpdateModal] = useState(false);
  const [updateText, setUpdateText] = useState("");
  const [editingUpdate, setEditingUpdate] = useState<{ id: string; body: string } | null>(null);
  const [editUpdateText, setEditUpdateText] = useState("");

  // Edit task modal
  const [editingTask, setEditingTask] = useState<TripTask | null>(null);
  const [taskEditTitle, setTaskEditTitle] = useState("");
  const [taskEditAssignedId, setTaskEditAssignedId] = useState<string | null>(null);
  const [taskEditDueDate, setTaskEditDueDate] = useState("");
  const [taskEditChecklist, setTaskEditChecklist] = useState("General");
  const taskEditInitialRef = useRef({ title: "", assignedId: null as string | null, dueDate: "", checklist: "General" });

  const taskEditAutosave = useAutoSave({
    enabled: !!editingTask,
    value: { title: taskEditTitle, assignedId: taskEditAssignedId, dueDate: taskEditDueDate, checklist: taskEditChecklist },
    initialValue: taskEditInitialRef.current,
    canSave: (v) => v.title.trim().length > 0,
    onSave: async (v) => {
      if (!editingTask) return;
      await updateTask.mutateAsync({
        id: editingTask.id,
        tripId: editingTask.trip_id,
        updates: {
          title: v.title.trim(),
          assigned_member_id: v.assignedId,
          due_date: v.dueDate || null,
          checklist_name: v.checklist,
        },
      });
    },
  });

  const openEditTask = (task: TripTask) => {
    taskEditInitialRef.current = {
      title: task.title,
      assignedId: task.assigned_member_id ?? null,
      dueDate: task.due_date ?? "",
      checklist: task.checklist_name ?? "General",
    };
    setEditingTask(task);
    setTaskEditTitle(task.title);
    setTaskEditAssignedId(task.assigned_member_id ?? null);
    setTaskEditDueDate(task.due_date ?? "");
    setTaskEditChecklist(task.checklist_name ?? "General");
  };

  const handleSaveEditTask = async () => {
    if (!editingTask || !taskEditTitle.trim()) return;
    try {
      await taskEditAutosave.flush();
      setEditingTask(null);
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleCloseEditTask = async () => {
    try { await taskEditAutosave.flush(); } catch (_) {}
    setEditingTask(null);
  };

  const { data: completedItems = [] } = useCompletedChecklistItems("trip", id);

  // Edit trip modal
  const [showEditModal, setShowEditModal] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editDestination, setEditDestination] = useState("");
  const [editDeparture, setEditDeparture] = useState("");
  const [editReturn, setEditReturn] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editAssignedTo, setEditAssignedTo] = useState<string>("all");
  const tripEditInitialRef = useRef({ title: "", destination: "", departure: "", returnD: "", notes: "", assignedTo: "all" });

  const tripEditAutosave = useAutoSave({
    enabled: showEditModal && !!trip,
    value: { title: editTitle, destination: editDestination, departure: editDeparture, returnD: editReturn, notes: editNotes, assignedTo: editAssignedTo },
    initialValue: tripEditInitialRef.current,
    canSave: (v) => v.title.trim().length > 0,
    onSave: async (v) => {
      if (!trip) return;
      await updateTrip.mutateAsync({
        id: trip.id,
        updates: {
          title: v.title.trim(),
          destination: v.destination.trim(),
          departure_date: v.departure,
          return_date: v.returnD,
          notes: v.notes.trim() || null,
          assigned_to: v.assignedTo,
        },
      });
    },
  });

  // Add checklist modal
  const [showAddChecklist, setShowAddChecklist] = useState(false);
  const [newChecklistName, setNewChecklistName] = useState("");
  const [localChecklists, setLocalChecklists] = useState<string[]>(["General"]);

  // Add item modal
  const [addItemChecklist, setAddItemChecklist] = useState<string | null>(null);

  // Apply-templates modal (Feature 1)
  const [showApplyTemplates, setShowApplyTemplates] = useState(false);
  const [selectedTemplateIds, setSelectedTemplateIds] = useState<string[]>([]);
  const [applyingTemplates, setApplyingTemplates] = useState(false);

  // Move-to-checklist modal
  const [movingTask, setMovingTask] = useState<TripTask | null>(null);

  // Completed section toggle
  const [showCompleted, setShowCompleted] = useState(false);

  // Realtime subscription
  useEffect(() => {
    if (!id) return;
    const channel = supabase
      .channel(`trip_tasks:${id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "trip_tasks", filter: `trip_id=eq.${id}` }, () => refetch())
      .on("postgres_changes", { event: "*", schema: "public", table: "trip_updates", filter: `trip_id=eq.${id}` }, () => refetch())
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  }, [id]);

  const handleAddUpdate = async () => {
    if (!updateText.trim() || !currentMember || !id) return;
    try {
      await addUpdate.mutateAsync({ trip_id: id, author_id: currentMember.id, body: updateText.trim() });
      setUpdateText("");
      setShowUpdateModal(false);
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleSaveEditUpdate = async () => {
    if (!editingUpdate || !editUpdateText.trim() || !id) return;
    try {
      await editUpdate.mutateAsync({ id: editingUpdate.id, body: editUpdateText.trim(), tripId: id });
      setEditingUpdate(null);
      setEditUpdateText("");
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const openEdit = () => {
    if (!trip) return;
    const initial = {
      title: trip.title,
      destination: trip.destination,
      departure: trip.departure_date,
      returnD: trip.return_date,
      notes: plainTextToHtml(trip.notes ?? ""),
      assignedTo: (trip as any).assigned_to ?? "all",
    };
    tripEditInitialRef.current = initial;
    setEditTitle(initial.title);
    setEditDestination(initial.destination);
    setEditDeparture(initial.departure);
    setEditReturn(initial.returnD);
    setEditNotes(initial.notes);
    setEditAssignedTo(initial.assignedTo);
    setShowEditModal(true);
  };

  const handleSaveEdit = async () => {
    if (!trip || !editTitle.trim()) return;
    try {
      await tripEditAutosave.flush();
      setShowEditModal(false);
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleCloseEditTrip = async () => {
    try { await tripEditAutosave.flush(); } catch (_) {}
    setShowEditModal(false);
  };

  const handleDeleteTrip = () => {
    if (!trip) return;
    showConfirm(
      "Delete trip?",
      `Remove "${trip.title}"? This cannot be undone.`,
      async () => {
        try {
          await deleteTrip.mutateAsync({ id: trip.id, householdId: trip.household_id });
          handleBack();
        } catch (e: any) {
          showAlert("Error", e.message);
        }
      },
      true
    );
  };

  const handleAddChecklist = () => {
    const name = newChecklistName.trim();
    if (!name) return;
    if (!localChecklists.includes(name)) {
      setLocalChecklists((prev) => [...prev, name]);
    }
    setNewChecklistName("");
    setShowAddChecklist(false);
    // Immediately open the add-task modal so the checklist is saved via a task
    setAddItemChecklist(name);
  };

  const handleDeleteChecklist = (name: string) => {
    const tasks = tasksByChecklist[name] ?? [];
    showConfirm(
      `Delete "${name}"?`,
      tasks.length > 0
        ? `This will permanently remove ${tasks.length} item${tasks.length === 1 ? "" : "s"}.`
        : "This checklist is empty and will be removed.",
      async () => {
        try {
          for (const task of tasks) {
            await deleteTask.mutateAsync({ taskId: task.id, tripId: task.trip_id });
          }
          setLocalChecklists((prev) => prev.filter((n) => n !== name));
        } catch (e: any) {
          showAlert("Error", e.message);
        }
      },
      true
    );
  };

  const handleAddItem = async (
    title: string,
    assignedMemberId: string | null,
    dueDate: string | null
  ) => {
    if (!addItemChecklist || !id) return;
    const tasks = trip?.tasks ?? [];
    const groupTasks = tasks.filter((t) => t.checklist_name === addItemChecklist);
    const nextOrder = groupTasks.length > 0
      ? Math.max(...groupTasks.map((t) => t.sort_order)) + 1
      : 0;
    try {
      await createTask.mutateAsync({
        trip_id: id,
        title,
        is_completed: false,
        completed_at: null,
        sort_order: nextOrder,
        checklist_name: addItemChecklist,
        assigned_member_id: assignedMemberId,
        due_date: dueDate,
      });
      setAddItemChecklist(null);
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleApplyTemplates = async () => {
    if (!id || selectedTemplateIds.length === 0) return;
    const CHECKLIST = "Packing";
    setApplyingTemplates(true);
    try {
      // Merge items from every selected template, deduping case-insensitively
      // and preserving first-seen order across the selected lists.
      const seen = new Set<string>();
      const merged: string[] = [];
      for (const tpl of packingTemplates.filter((t) => selectedTemplateIds.includes(t.id))) {
        for (const item of tpl.items) {
          const key = item.title.trim().toLowerCase();
          if (!key || seen.has(key)) continue;
          seen.add(key);
          merged.push(item.title.trim());
        }
      }

      // Skip titles already present in the activity's Packing checklist.
      const existing = new Set(
        (trip?.tasks ?? [])
          .filter((t) => (t.checklist_name ?? "General") === CHECKLIST)
          .map((t) => t.title.trim().toLowerCase())
      );
      const toAdd = merged.filter((title) => !existing.has(title.toLowerCase()));

      if (toAdd.length === 0) {
        showAlert("Nothing to add", "All items from the selected lists are already on this activity.");
        setApplyingTemplates(false);
        return;
      }

      // Continue numbering after any existing Packing items.
      const packingTasks = (trip?.tasks ?? []).filter(
        (t) => (t.checklist_name ?? "General") === CHECKLIST
      );
      let nextOrder =
        packingTasks.length > 0 ? Math.max(...packingTasks.map((t) => t.sort_order)) + 1 : 0;

      for (const title of toAdd) {
        await createTask.mutateAsync({
          trip_id: id,
          title,
          is_completed: false,
          completed_at: null,
          sort_order: nextOrder++,
          checklist_name: CHECKLIST,
          assigned_member_id: null,
          due_date: null,
        });
      }

      setShowApplyTemplates(false);
      setSelectedTemplateIds([]);
    } catch (e: any) {
      showAlert("Error", e.message);
    } finally {
      setApplyingTemplates(false);
    }
  };

  const handleComplete = async (task: TripTask) => {
    await impactLight();
    try {
      await completeTask.mutateAsync({
        task,
        completedByMemberId: currentMember?.id ?? null,
      });
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleQuickMoveToChecklist = (task: TripTask) => {
    setMovingTask(task);
  };

  const handleDelete = (task: TripTask) => {
    showConfirm(
      "Remove task?",
      `"${task.title}" will be removed.`,
      () => deleteTask.mutateAsync({ taskId: task.id, tripId: task.trip_id })
        .catch((e: any) => showAlert("Error", e.message)),
      true
    );
  };

  if (!trip) return null;

  const allTasks = trip.tasks ?? [];
  const sortedUpdates = [...((trip as any).trip_updates ?? [])].sort(
    (a: any, b: any) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );

  // Merge server-side checklist names with local ones
  const serverNames = Array.from(new Set(allTasks.map((t) => t.checklist_name ?? "General")));
  const checklistNames = Array.from(new Set([...localChecklists, ...serverNames]));

  const tasksByChecklist: Record<string, TripTask[]> = {};
  for (const name of checklistNames) {
    tasksByChecklist[name] = allTasks
      .filter((t) => (t.checklist_name ?? "General") === name)
      .sort((a, b) => a.sort_order - b.sort_order);
  }

  const totalActive = allTasks.length;
  const daysUntil = Math.ceil(
    (new Date(trip.departure_date).getTime() - Date.now()) / 86400000
  );

  return (
    <SafeAreaView className="flex-1 bg-gray-50" edges={["top"]}>
      {/* Nav */}
      <View className="flex-row items-center px-4 py-3 border-b border-gray-100 bg-white">
        <TouchableOpacity onPress={() => handleBack()} className="mr-4">
          <Text className="text-green-700 text-base">← Back</Text>
        </TouchableOpacity>
        <View className="flex-1">
          <Text className="text-lg font-semibold text-gray-900" numberOfLines={1}>
            {trip.title}
          </Text>
          <Text className="text-xs text-gray-400">
            {trip.destination} · {formatDateShort(trip.departure_date)} – {formatDateShort(trip.return_date)}
            {daysUntil > 0 ? ` · ${daysUntil}d away` : daysUntil === 0 ? " · Today!" : " · Past"}
          </Text>
        </View>
        <TouchableOpacity onPress={openEdit} className="ml-2">
          <Text className="text-blue-600 text-sm font-medium">Edit</Text>
        </TouchableOpacity>
      </View>
      {fromWow && (
        <View className="flex-row items-center px-4 py-2 gap-4" style={{ backgroundColor: "#FFF8F0" }}>
          <TouchableOpacity onPress={() => router.replace("/(app)/(home)")}>
            <Text className="text-xs font-semibold" style={{ color: "#FC9853" }}>← Dashboard</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => router.push("/(app)/(activity)")}>
            <Text className="text-xs font-semibold text-blue-500">Activity →</Text>
          </TouchableOpacity>
        </View>
      )}

      <ScrollView contentContainerClassName="px-4 py-4 pb-16">
        {trip.notes && (
          <Card className="mb-4">
            <Text className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-1">Notes</Text>
            <RichTextViewer html={trip.notes} />
          </Card>
        )}

        {/* Stats */}
        <View className="flex-row gap-3 mb-4">
          <View className="flex-1 bg-blue-50 rounded-xl p-3">
            <Text className="text-xl font-bold text-gray-900">{totalActive}</Text>
            <Text className="text-xs text-gray-500 mt-0.5">Active tasks</Text>
          </View>
          <View className="flex-1 bg-green-50 rounded-xl p-3">
            <Text className="text-xl font-bold text-gray-900">{completedItems.length}</Text>
            <Text className="text-xs text-gray-500 mt-0.5">Completed</Text>
          </View>
          <View className={`flex-1 rounded-xl p-3 ${daysUntil > 7 ? "bg-gray-50" : daysUntil >= 0 ? "bg-amber-50" : "bg-red-50"}`}>
            <Text className="text-xl font-bold text-gray-900">
              {daysUntil >= 0 ? daysUntil : Math.abs(daysUntil)}
            </Text>
            <Text className="text-xs text-gray-500 mt-0.5">
              {daysUntil >= 0 ? "Days away" : "Days ago"}
            </Text>
          </View>
        </View>

        {/* Checklists */}
        {checklistNames.map((name) => (
          <View key={name} className="mb-4">
            <View className="flex-row items-center justify-between mb-2">
              <Text className="text-sm font-bold text-gray-700 uppercase tracking-wide">
                {name}
              </Text>
              <View className="flex-row items-center gap-2">
                <TouchableOpacity
                  onPress={() => handleDeleteChecklist(name)}
                  className="w-6 h-6 rounded-full bg-red-50 border border-red-200 items-center justify-center"
                >
                  <Text className="text-red-400 text-xs font-bold leading-none">×</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setAddItemChecklist(name)}
                  className="bg-blue-600 rounded-full px-3 py-0.5"
                >
                  <Text className="text-white text-xs font-semibold">+ Add</Text>
                </TouchableOpacity>
              </View>
            </View>
            <Card>
              {tasksByChecklist[name].length === 0 ? (
                <Text className="text-gray-400 text-sm text-center py-3">
                  No tasks yet — tap + Add
                </Text>
              ) : (
                tasksByChecklist[name].map((task) => (
                  <TaskRow
                    key={task.id}
                    task={task}
                    members={members}
                    onComplete={() => handleComplete(task)}
                    onEdit={() => openEditTask(task)}
                    onDelete={() => handleDelete(task)}
                    onMoveToChecklist={() => handleQuickMoveToChecklist(task)}
                    showMoveButton={checklistNames.length > 1}
                  />
                ))
              )}
            </Card>
          </View>
        ))}

        {/* Add Checklist */}
        {showAddChecklist ? (
          <View className="flex-row items-center gap-2 mb-4">
            <TextInput
              className="flex-1 bg-white border border-gray-200 rounded-xl px-3 py-2 text-sm text-gray-900"
              placeholder="Checklist name (e.g. Packing)"
              value={newChecklistName}
              onChangeText={setNewChecklistName}
              onSubmitEditing={handleAddChecklist}
              autoFocus
              returnKeyType="done"
              placeholderTextColor="#9ca3af"
            />
            <TouchableOpacity
              onPress={handleAddChecklist}
              disabled={!newChecklistName.trim()}
              className={`px-3 py-2 rounded-xl ${newChecklistName.trim() ? "bg-blue-600" : "bg-gray-200"}`}
            >
              <Text className={`text-sm font-semibold ${newChecklistName.trim() ? "text-white" : "text-gray-400"}`}>
                Create
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => { setShowAddChecklist(false); setNewChecklistName(""); }}
            >
              <Text className="text-gray-400 text-sm">Cancel</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <View className="flex-row items-center gap-4 mb-4 py-2">
            <TouchableOpacity onPress={() => setShowAddChecklist(true)}>
              <Text className="text-blue-600 text-sm font-medium">+ Add Checklist</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                setSelectedTemplateIds([]);
                setShowApplyTemplates(true);
              }}
            >
              <Text className="text-blue-600 text-sm font-medium">🧳 Apply Templates</Text>
            </TouchableOpacity>
          </View>
        )}

        {/* Updates */}
        <View className="flex-row items-center justify-between mb-3 mt-2">
          <Text className="text-sm font-semibold text-gray-500 uppercase tracking-wider">
            Updates ({sortedUpdates.length})
          </Text>
          <TouchableOpacity
            onPress={() => setShowUpdateModal(true)}
            className="bg-blue-600 rounded-full px-3 py-1"
          >
            <Text className="text-white text-sm font-medium">+ Add</Text>
          </TouchableOpacity>
        </View>

        {sortedUpdates.length === 0 ? (
          <Card className="mb-4">
            <Text className="text-gray-400 text-sm text-center py-3">
              No updates yet. Tap + Add to post the first one.
            </Text>
          </Card>
        ) : (
          sortedUpdates.map((update: any) => {
            const author = members.find((m) => m.id === update.author_id);
            const isMyUpdate = currentMember && update.author_id === currentMember.id;
            return (
              <Card key={update.id} className="mb-3">
                <View className="flex-row items-center mb-2">
                  {author && <MemberAvatar member={author as any} size="sm" />}
                  <View className="ml-2 flex-1">
                    <Text className="text-xs text-gray-400">
                      {formatDateTime(update.created_at)}
                      {author ? ` · ${author.display_name}` : ""}
                    </Text>
                  </View>
                  {isMyUpdate && (
                    <TouchableOpacity
                      onPress={() => {
                        setEditingUpdate({ id: update.id, body: update.body });
                        setEditUpdateText(update.body);
                      }}
                    >
                      <Text className="text-blue-500 text-xs font-medium">Edit</Text>
                    </TouchableOpacity>
                  )}
                </View>
                <Text className="text-gray-700 text-sm leading-relaxed">{update.body}</Text>
              </Card>
            );
          })
        )}

        {/* Completed items */}
        {completedItems.length > 0 && (
          <View className="mb-4">
            <TouchableOpacity
              onPress={() => setShowCompleted(!showCompleted)}
              className="flex-row items-center justify-between mb-2"
            >
              <Text className="text-sm font-bold text-gray-400 uppercase tracking-wide">
                Completed ({completedItems.length})
              </Text>
              <Text className="text-gray-400 text-xs">{showCompleted ? "Hide" : "Show"}</Text>
            </TouchableOpacity>
            {showCompleted && (
              <Card>
                {completedItems.map((item) => (
                  <View key={item.id} className="flex-row items-center py-2 border-b border-gray-50">
                    <TouchableOpacity
                      onPress={() => uncompleteItem.mutate({ item })}
                      className="w-5 h-5 rounded bg-green-500 mr-3 items-center justify-center"
                    >
                      <Text className="text-white text-xs font-bold">✓</Text>
                    </TouchableOpacity>
                    <View className="flex-1">
                      <Text className="text-sm text-gray-400 line-through">{item.title}</Text>
                      {item.checklist_name && item.checklist_name !== "General" && (
                        <Text className="text-xs text-gray-300">{item.checklist_name}</Text>
                      )}
                    </View>
                    <TouchableOpacity
                      onPress={() =>
                        deleteCompleted.mutate({ id: item.id, sourceType: "trip", sourceId: id! })
                      }
                      className="ml-2 p-1"
                    >
                      <Text className="text-gray-300 text-sm">×</Text>
                    </TouchableOpacity>
                  </View>
                ))}
              </Card>
            )}
          </View>
        )}
      </ScrollView>

      {/* Apply Templates Modal */}
      <Modal
        visible={showApplyTemplates}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowApplyTemplates(false)}
      >
        <SafeAreaView className="flex-1 bg-gray-50">
          <View className="flex-row items-center px-4 py-3 border-b border-gray-100 bg-white">
            <TouchableOpacity onPress={() => setShowApplyTemplates(false)} className="mr-4">
              <Text className="text-blue-600 text-base">Cancel</Text>
            </TouchableOpacity>
            <Text className="flex-1 text-base font-semibold text-gray-900">Apply Packing Templates</Text>
            <TouchableOpacity
              onPress={handleApplyTemplates}
              disabled={selectedTemplateIds.length === 0 || applyingTemplates}
            >
              <Text
                className={`text-base font-semibold ${
                  selectedTemplateIds.length > 0 && !applyingTemplates ? "text-blue-600" : "text-gray-300"
                }`}
              >
                {applyingTemplates ? "Adding…" : "Add"}
              </Text>
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerClassName="px-4 py-4" keyboardShouldPersistTaps="handled">
            <Text className="text-xs text-gray-500 mb-4">
              Select one or more lists. Their items are added to a{" "}
              <Text className="font-semibold">Packing</Text> checklist, with duplicates removed.
            </Text>
            {packingTemplates.length === 0 ? (
              <View className="items-center py-10">
                <Text className="text-4xl mb-3">🧳</Text>
                <Text className="text-base font-semibold text-gray-700">No templates yet</Text>
                <Text className="text-sm text-gray-400 mt-1 text-center">
                  Create packing lists in Settings → Home → Packing List Templates.
                </Text>
              </View>
            ) : (
              packingTemplates.map((tpl) => {
                const selected = selectedTemplateIds.includes(tpl.id);
                return (
                  <TouchableOpacity
                    key={tpl.id}
                    onPress={() =>
                      setSelectedTemplateIds((prev) =>
                        prev.includes(tpl.id)
                          ? prev.filter((x) => x !== tpl.id)
                          : [...prev, tpl.id]
                      )
                    }
                    className={`mb-3 rounded-xl border p-3 ${
                      selected ? "bg-blue-50 border-blue-300" : "bg-white border-gray-200"
                    }`}
                  >
                    <View className="flex-row items-center">
                      <View
                        className={`w-5 h-5 rounded border mr-3 items-center justify-center ${
                          selected ? "bg-blue-600 border-blue-600" : "border-gray-300 bg-white"
                        }`}
                      >
                        {selected && <Text className="text-white text-xs font-bold">✓</Text>}
                      </View>
                      <Text className="flex-1 text-sm font-semibold text-gray-900">{tpl.name}</Text>
                      <Text className="text-xs text-gray-400">
                        {tpl.items.length} item{tpl.items.length === 1 ? "" : "s"}
                      </Text>
                    </View>
                    {tpl.items.length > 0 && (
                      <Text className="text-xs text-gray-400 mt-1 ml-8" numberOfLines={1}>
                        {tpl.items.map((i) => i.title).join(", ")}
                      </Text>
                    )}
                  </TouchableOpacity>
                );
              })
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Add Item Modal */}
      <AddItemModal
        visible={addItemChecklist !== null}
        checklistName={addItemChecklist ?? ""}
        members={members}
        onAdd={handleAddItem}
        onClose={() => setAddItemChecklist(null)}
      />

      {/* Edit Task Modal */}
      <Modal
        visible={editingTask !== null}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setEditingTask(null)}
      >
        <SafeAreaView className="flex-1 bg-gray-50">
          <View className="flex-row items-center px-4 py-3 border-b border-gray-100 bg-white">
            <TouchableOpacity onPress={() => setEditingTask(null)} className="mr-4">
              <Text className="text-blue-600 text-base">Cancel</Text>
            </TouchableOpacity>
            <Text className="flex-1 text-base font-semibold text-gray-900">Edit Task</Text>
            <TouchableOpacity onPress={handleSaveEditTask} disabled={!taskEditTitle.trim() || updateTask.isPending}>
              <Text className={`text-base font-semibold ${taskEditTitle.trim() ? "text-blue-600" : "text-gray-300"}`}>
                Save
              </Text>
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerClassName="px-4 py-4" keyboardShouldPersistTaps="handled">
            <Text className="text-sm font-medium text-gray-700 mb-1">Task</Text>
            <TextInput
              className="bg-white border border-gray-200 rounded-xl px-4 py-3 text-base text-gray-900 mb-4"
              value={taskEditTitle}
              onChangeText={setTaskEditTitle}
              autoFocus
              placeholderTextColor="#9ca3af"
            />

            <Text className="text-sm font-medium text-gray-700 mb-2">Assign to (optional)</Text>
            <View className="flex-row flex-wrap gap-2 mb-4">
              {members.map((m) => (
                <TouchableOpacity
                  key={m.id}
                  onPress={() => setTaskEditAssignedId(taskEditAssignedId === m.id ? null : m.id)}
                  className={`flex-row items-center gap-2 px-3 py-1.5 rounded-full border ${
                    taskEditAssignedId === m.id ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                  }`}
                >
                  <MemberAvatar member={m as any} size="sm" />
                  <Text className={`text-sm font-medium ${taskEditAssignedId === m.id ? "text-white" : "text-gray-700"}`}>
                    {m.display_name.split(" ")[0]}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <DateInput preferToday label="Due Date (optional)" value={taskEditDueDate} onChange={setTaskEditDueDate} />

            <Text className="text-sm font-medium text-gray-700 mb-2 mt-2">Move to Checklist</Text>
            <View className="flex-row flex-wrap gap-2 mb-6">
              {checklistNames.map((n) => (
                <TouchableOpacity
                  key={n}
                  onPress={() => setTaskEditChecklist(n)}
                  className={`px-3 py-1.5 rounded-full border ${
                    taskEditChecklist === n ? "bg-indigo-600 border-indigo-600" : "bg-white border-gray-200"
                  }`}
                >
                  <Text className={`text-sm font-medium ${taskEditChecklist === n ? "text-white" : "text-gray-700"}`}>
                    {n}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Button
              title="Save Changes"
              onPress={handleSaveEditTask}
              loading={updateTask.isPending}
              className="mb-3"
            />
            <TouchableOpacity
              onPress={() => {
                if (!editingTask) return;
                showConfirm("Remove task?", `"${editingTask.title}"`, () => {
                  deleteTask.mutate({ taskId: editingTask.id, tripId: editingTask.trip_id });
                  setEditingTask(null);
                }, true);
              }}
              className="items-center py-3"
            >
              <Text className="text-red-500 font-medium">Delete Task</Text>
            </TouchableOpacity>
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Move to Checklist Modal */}
      <Modal
        visible={!!movingTask}
        animationType="slide"
        presentationStyle="formSheet"
        onRequestClose={() => setMovingTask(null)}
      >
        <SafeAreaView className="flex-1 bg-gray-50" edges={["top"]}>
          <View className="flex-row items-center px-4 py-3 border-b border-gray-100 bg-white">
            <Text className="flex-1 text-base font-semibold text-gray-900">Move to Checklist</Text>
            <TouchableOpacity onPress={() => setMovingTask(null)}>
              <Text className="text-blue-600 text-sm font-medium">Cancel</Text>
            </TouchableOpacity>
          </View>
          {movingTask && checklistNames
            .filter((n) => n !== (movingTask.checklist_name ?? "General"))
            .map((name) => (
              <TouchableOpacity
                key={name}
                onPress={() => {
                  updateTask
                    .mutateAsync({ id: movingTask.id, tripId: movingTask.trip_id, updates: { checklist_name: name } })
                    .then(() => setMovingTask(null))
                    .catch((e: any) => showAlert("Error", e.message));
                }}
                className="flex-row items-center justify-between px-4 py-4 bg-white border-b border-gray-100"
              >
                <Text className="text-base text-gray-900">{name}</Text>
                <Text className="text-gray-400 text-base">→</Text>
              </TouchableOpacity>
            ))}
        </SafeAreaView>
      </Modal>

      {/* Edit Trip Modal */}
      <Modal
        visible={showEditModal}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowEditModal(false)}
      >
        <SafeAreaView className="flex-1 bg-gray-50">
          <View className="flex-row items-center px-4 py-3 border-b border-gray-100 bg-white">
            <TouchableOpacity onPress={() => setShowEditModal(false)} className="mr-4">
              <Text className="text-blue-600 text-base">Cancel</Text>
            </TouchableOpacity>
            <Text className="flex-1 text-lg font-semibold text-gray-900">Edit Trip</Text>
            <TouchableOpacity onPress={handleSaveEdit}>
              <Text className="text-blue-600 text-base font-semibold">Save</Text>
            </TouchableOpacity>
          </View>
          <ScrollView contentContainerClassName="px-4 py-4" keyboardShouldPersistTaps="handled">
            <Input label="Trip Title" value={editTitle} onChangeText={setEditTitle} placeholder="e.g. Summer Vacation" />
            <Input label="Destination" value={editDestination} onChangeText={setEditDestination} placeholder="e.g. Paris, France" />
            <DateInput label="Departure Date" value={editDeparture} onChange={setEditDeparture} />
            <DateInput label="Return Date" value={editReturn} onChange={setEditReturn} />
            <RichTextEditor
              label="Notes (optional)"
              value={editNotes}
              onChange={setEditNotes}
              placeholder="Packing notes, reservations, etc..."
            />
            <Text className="text-sm font-medium text-gray-700 mb-2">Assign To</Text>
            <View className="flex-row flex-wrap gap-2 mb-6">
              {[{ label: "All", value: "all" }, ...members.map((m) => ({ label: m.display_name, value: m.display_name }))].map((opt) => (
                <TouchableOpacity
                  key={opt.value}
                  onPress={() => setEditAssignedTo(opt.value)}
                  className={`px-3 py-1.5 rounded-full border ${
                    editAssignedTo === opt.value ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                  }`}
                >
                  <Text className={`text-sm font-medium ${editAssignedTo === opt.value ? "text-white" : "text-gray-700"}`}>
                    {opt.label}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>

            <Button title="Save Changes" onPress={handleSaveEdit} loading={updateTrip.isPending} />
            <TouchableOpacity onPress={handleDeleteTrip} className="mt-3 items-center py-3">
              <Text className="text-red-500 font-medium">Delete Trip</Text>
            </TouchableOpacity>
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* Add Update Modal */}
      <Modal visible={showUpdateModal} animationType="slide" presentationStyle="pageSheet">
        <View className="flex-1 bg-gray-50 px-4 pt-6">
          <View className="flex-row items-center mb-4">
            <TouchableOpacity onPress={() => { setShowUpdateModal(false); setUpdateText(""); }}>
              <Text className="text-blue-600 text-base">Cancel</Text>
            </TouchableOpacity>
            <Text className="flex-1 text-center text-lg font-semibold">Add Update</Text>
            <TouchableOpacity onPress={handleAddUpdate} disabled={!updateText.trim() || addUpdate.isPending}>
              <Text className={`text-base font-semibold ${updateText.trim() ? "text-blue-600" : "text-gray-300"}`}>Post</Text>
            </TouchableOpacity>
          </View>
          <Text className="text-xs text-gray-400 mb-3">Posting as {currentMember?.display_name ?? "you"}</Text>
          <TextInput
            className="bg-white border border-gray-200 rounded-2xl p-4 text-base text-gray-900 min-h-[120px]"
            placeholder="What's the latest on this activity?"
            value={updateText}
            onChangeText={setUpdateText}
            multiline
            autoFocus
            textAlignVertical="top"
            placeholderTextColor="#9ca3af"
          />
        </View>
      </Modal>

      {/* Edit Update Modal */}
      <Modal visible={!!editingUpdate} animationType="slide" presentationStyle="pageSheet">
        <View className="flex-1 bg-gray-50 px-4 pt-6">
          <View className="flex-row items-center mb-4">
            <TouchableOpacity onPress={() => { setEditingUpdate(null); setEditUpdateText(""); }}>
              <Text className="text-blue-600 text-base">Cancel</Text>
            </TouchableOpacity>
            <Text className="flex-1 text-center text-lg font-semibold">Edit Update</Text>
            <TouchableOpacity onPress={handleSaveEditUpdate} disabled={!editUpdateText.trim() || editUpdate.isPending}>
              <Text className={`text-base font-semibold ${editUpdateText.trim() ? "text-blue-600" : "text-gray-300"}`}>Save</Text>
            </TouchableOpacity>
          </View>
          <TextInput
            className="bg-white border border-gray-200 rounded-2xl p-4 text-base text-gray-900 min-h-[120px]"
            value={editUpdateText}
            onChangeText={setEditUpdateText}
            multiline
            autoFocus
            textAlignVertical="top"
            placeholderTextColor="#9ca3af"
          />
        </View>
      </Modal>
    </SafeAreaView>
  );
}
