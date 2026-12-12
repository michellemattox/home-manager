import React, { useRef, useState, useMemo } from "react";
import { useAutoSave } from "@/hooks/useAutoSave";
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Modal,
  RefreshControl,
  Linking,
  Platform,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useHouseholdStore } from "@/stores/householdStore";
import { useAuthStore } from "@/stores/authStore";
import { useGiftFilterStore } from "@/stores/giftFilterStore";
import { useAppRefresh } from "@/hooks/useAppRefresh";
import { useGiftChanges, type GiftChangeTag } from "@/hooks/useGiftChanges";
import {
  useGifts,
  useCreateGift,
  useUpdateGift,
  useMarkGiftBought,
  useMarkGiftSetBought,
  useMoveGiftSetToList,
  useDeleteGift,
  useClearGiftHolidays,
  useMyGiftPurchases,
  useBuyGifts,
  useUnbuyGifts,
  useUpdateGiftPurchase,
  useGiftAlerts,
  useDismissGiftAlerts,
  useGiftBudgets,
  useUpsertGiftBudget,
  useDeleteGiftBudget,
} from "@/hooks/useGifts";
import { Card } from "@/components/ui/Card";
import { Badge } from "@/components/ui/Badge";
import { DateInput } from "@/components/ui/DateInput";
import { SearchBar } from "@/components/ui/SearchBar";
import { matchesQuery } from "@/utils/searchUtils";
import { showAlert, showConfirm } from "@/lib/alert";
import { formatDateSlash } from "@/utils/dateUtils";
import type { Gift, GiftAlert, GiftHoliday, GiftPriority, GiftPurchase } from "@/types/app.types";
import { AppHeader } from "@/components/ui/AppHeader";

import type { GiftSortMode } from "@/stores/giftFilterStore";
type SortMode = GiftSortMode;

// Sentinel recipient id for the shared "Home" list (stored as NULL in DB).
const HOME_LIST_ID = "__home__";

const PRIORITY_OPTIONS: { label: string; value: GiftPriority }[] = [
  { label: "High", value: "high" },
  { label: "Medium", value: "medium" },
  { label: "Low", value: "low" },
];

// Occasion picked when a person-list gift is marked Bought (stored on your private
// gift_purchases row, migration 066). Clear removes them from YOUR view/total;
// the nightly auto-clear deletes them from everyone's lists after the holiday.
// The shared Home list never gets a holiday.
const HOLIDAY_OPTIONS: { label: string; value: GiftHoliday; emoji: string }[] = [
  { label: "Birthday", value: "birthday", emoji: "🎂" },
  { label: "Christmas", value: "christmas", emoji: "🎄" },
  { label: "Anniversary", value: "anniversary", emoji: "💍" },
  { label: "Other", value: "other", emoji: "🎁" },
];
const HOLIDAY_LABEL: Record<GiftHoliday, string> = {
  birthday: "Birthday",
  christmas: "Christmas",
  anniversary: "Anniversary",
  other: "Other",
};
// Clear-modal key for bought items with no holiday (Home list + untagged).
const UNTAGGED_KEY = "__untagged__";

// Prefix for synthetic gift ids built from a purchase whose gift was deleted.
const ORPHAN_PREFIX = "purchase:";

// Budget color: normal under 90%, orange 90%–<100%, red at 100%+.
function budgetColorClass(spent: number, budget: number): string {
  if (budget <= 0) return "text-gray-900";
  const ratio = spent / budget;
  if (ratio >= 1) return "text-red-600";
  if (ratio >= 0.9) return "text-orange-500";
  return "text-gray-900";
}

function alertMessage(a: GiftAlert): string {
  const name = a.gift_name || "Untitled gift";
  if (a.kind === "deleted") {
    return `Your bought item "${name}" has been deleted from the list. It stays in your Bought section and total.`;
  }
  return `Your bought item "${name}" has been modified: ${a.changes.join("; ")}.`;
}

const PRIORITY_RANK: Record<GiftPriority, number> = { high: 0, medium: 1, low: 2 };
const PRIORITY_VARIANT: Record<GiftPriority, "danger" | "warning" | "info"> = {
  high: "danger",
  medium: "warning",
  low: "info",
};

function normalizeUrl(raw: string): string {
  const t = raw.trim();
  if (!t) return "";
  if (/^https?:\/\//i.test(t)) return t;
  return `https://${t}`;
}

function formatPrice(p: number | null): string {
  if (p == null) return "";
  return `$${p.toFixed(2)}`;
}

// ─── GiftFormFields (outside screen to prevent focus loss) ─────────────────────
function GiftFormFields(props: {
  name: string; setName: (v: string) => void;
  giftDate: string; setGiftDate: (v: string) => void;
  priority: GiftPriority | null; setPriority: (v: GiftPriority | null) => void;
  store: string; setStore: (v: string) => void;
  price: string; setPrice: (v: string) => void;
  color: string; setColor: (v: string) => void;
  size: string; setSize: (v: string) => void;
  link: string; setLink: (v: string) => void;
  setName_: string; setSetName: (v: string) => void;
  setSuggestions: string[];
}) {
  const { name, setName, giftDate, setGiftDate, priority, setPriority,
    store, setStore, price, setPrice, color, setColor, size, setSize, link, setLink,
    setName_, setSetName, setSuggestions } = props;

  // Autocomplete against existing set names on the current list. Every set name
  // that starts with what's typed (but isn't already an exact match) is offered.
  // As you type more, non-matching names fall off; delete back to a prefix and
  // they return.
  const setMatches = useMemo(() => {
    if (!setName_) return [] as string[];
    const lower = setName_.toLowerCase();
    return setSuggestions
      .filter((s) => s.toLowerCase().startsWith(lower) && s.toLowerCase() !== lower)
      .sort((a, b) => a.localeCompare(b));
  }, [setName_, setSuggestions]);
  // Inline greyed completion + Tab only when a single match remains, so the
  // completion is unambiguous. With multiple matches the user taps a pill.
  const ghostSuggestion = setMatches.length === 1 ? setMatches[0] : null;
  // Grey portion shown after the typed text. Slicing by the raw typed length
  // keeps the overlay aligned with the visible input (the typed prefix is
  // rendered transparent underneath the real input text).
  const ghostRemainder = ghostSuggestion ? ghostSuggestion.slice(setName_.length) : "";

  return (
    <>
      <Text className="text-sm font-medium text-gray-700 mb-1">Gift Name</Text>
      <TextInput
        className="bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-900 mb-4"
        value={name}
        onChangeText={setName}
        placeholder="e.g. Noise-cancelling headphones"
        placeholderTextColor="#9ca3af"
        autoFocus
      />

      <DateInput label="Date" value={giftDate} onChange={setGiftDate} />

      <Text className="text-sm font-medium text-gray-700 mb-2">Priority</Text>
      <View className="flex-row gap-2 mb-4">
        {PRIORITY_OPTIONS.map((p) => {
          const active = priority === p.value;
          return (
            <TouchableOpacity
              key={p.value}
              onPress={() => setPriority(active ? null : p.value)}
              className={`flex-1 py-2.5 rounded-xl border items-center ${
                active ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
              }`}
            >
              <Text className={`text-sm font-semibold ${active ? "text-white" : "text-gray-700"}`}>
                {p.label}
              </Text>
            </TouchableOpacity>
          );
        })}
      </View>

      <Text className="text-sm font-medium text-gray-700 mb-1">Store</Text>
      <TextInput
        className="bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-900 mb-4"
        value={store}
        onChangeText={setStore}
        placeholder="e.g. Amazon"
        placeholderTextColor="#9ca3af"
      />

      <Text className="text-sm font-medium text-gray-700 mb-1">Price</Text>
      <TextInput
        className="bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-900 mb-4"
        value={price}
        onChangeText={setPrice}
        placeholder="e.g. 49.99"
        placeholderTextColor="#9ca3af"
        keyboardType="decimal-pad"
      />

      <Text className="text-sm font-medium text-gray-700 mb-1">Color / Material</Text>
      <TextInput
        className="bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-900 mb-4"
        value={color}
        onChangeText={setColor}
        placeholder="e.g. Navy blue, leather"
        placeholderTextColor="#9ca3af"
      />

      <Text className="text-sm font-medium text-gray-700 mb-1">Size</Text>
      <TextInput
        className="bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-900 mb-4"
        value={size}
        onChangeText={setSize}
        placeholder="e.g. Medium, 9.5"
        placeholderTextColor="#9ca3af"
      />

      <Text className="text-sm font-medium text-gray-700 mb-1">Link to Item</Text>
      <TextInput
        className="bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-900 mb-4"
        value={link}
        onChangeText={setLink}
        placeholder="e.g. amazon.com/product/..."
        placeholderTextColor="#9ca3af"
        autoCapitalize="none"
        autoCorrect={false}
      />

      <Text className="text-sm font-medium text-gray-700 mb-1">Gift Set (optional)</Text>
      <View className="relative mb-1">
        <TextInput
          className="bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-900"
          value={setName_}
          onChangeText={setSetName}
          placeholder="e.g. Ski Outfit"
          placeholderTextColor="#9ca3af"
          onKeyPress={(e: any) => {
            if (Platform.OS !== "web") return;
            const key = e?.nativeEvent?.key;
            if (key === "Tab" && ghostSuggestion) {
              e.preventDefault?.();
              setSetName(ghostSuggestion);
            }
          }}
        />
        {/* Web-only greyed inline completion, aligned under the real input text. */}
        {Platform.OS === "web" && ghostRemainder ? (
          <View
            pointerEvents="none"
            className="absolute left-0 right-0 top-0 bottom-0 px-3 py-2.5"
          >
            <Text className="text-sm" numberOfLines={1}>
              <Text className="text-sm" style={{ color: "transparent" }}>
                {setName_}
              </Text>
              <Text className="text-sm text-gray-400">{ghostRemainder}</Text>
            </Text>
          </View>
        ) : null}
      </View>
      {/* Tappable suggestion pills — every set on this list matching what's typed.
          The list narrows as you type; tap one to fill (the reliable accept path
          on touch devices). */}
      {setMatches.length > 0 ? (
        <View className="flex-row flex-wrap gap-1.5 mb-1">
          {setMatches.map((s) => (
            <TouchableOpacity
              key={s}
              onPress={() => setSetName(s)}
              className="flex-row items-center gap-1.5 px-2.5 py-1 rounded-full bg-indigo-50 border border-indigo-200"
            >
              <Text className="text-xs font-semibold text-indigo-700">{s}</Text>
              {Platform.OS === "web" && setMatches.length === 1 ? (
                <Text className="text-[10px] text-indigo-400">Tab ⇥</Text>
              ) : null}
            </TouchableOpacity>
          ))}
        </View>
      ) : null}
      <Text className="text-xs text-gray-400 mb-4">
        Give two or more items on the same list the same set name to mark them as meant to be
        purchased together.
      </Text>
    </>
  );
}

function GiftCard({
  gift,
  purchase,
  orphan,
  canSeeBought,
  canMarkBought,
  buyerName,
  storeHint,
  changeTag,
  onMarkBought,
  onToggleReceived,
  onEdit,
  onDelete,
}: {
  gift: Gift;
  /** Session-only flag: someone else added / modified this since your last visit. */
  changeTag?: GiftChangeTag | null;
  /** The viewer's own private purchase of this gift (person lists), if any. */
  purchase: GiftPurchase | null;
  /** The gift was deleted from the list; this card is built from the purchase snapshot. */
  orphan: boolean;
  canSeeBought: boolean;
  canMarkBought: boolean;
  buyerName: string | null;
  storeHint: string | null;
  onMarkBought: (gift: Gift, bought: boolean) => void;
  onToggleReceived: (gift: Gift, received: boolean) => void;
  onEdit: (gift: Gift) => void;
  onDelete: (gift: Gift) => void;
}) {
  const openLink = async () => {
    if (!gift.link) return;
    try {
      await Linking.openURL(gift.link);
    } catch {
      showAlert("Unable to open link", gift.link);
    }
  };

  // Home list: shared bought state (unchanged). Person lists: only the viewer's
  // own private purchase counts — nobody else's is ever loaded.
  const isHomeList = gift.recipient_member_id == null && !orphan;
  const isBought = isHomeList ? gift.bought : purchase != null;
  const showBought = isHomeList ? canSeeBought && gift.bought : purchase != null;
  const received = purchase?.received_at != null;
  const boughtLabel = isHomeList
    ? (buyerName ? `✓ Bought by ${buyerName}` : "✓ Bought") +
      (gift.holiday ? ` · ${HOLIDAY_LABEL[gift.holiday as GiftHoliday]}` : "")
    : "✓ Bought" + (purchase?.holiday ? ` · ${HOLIDAY_LABEL[purchase.holiday]}` : "");

  return (
    <Card className="mb-3">
      <View className="flex-row items-start justify-between mb-2">
        <View className="flex-1 mr-2">
          {gift.link ? (
            <TouchableOpacity onPress={openLink}>
              <Text className="text-sm font-semibold text-blue-600 underline">
                {gift.name || "Untitled gift"}
              </Text>
            </TouchableOpacity>
          ) : (
            <Text className="text-sm font-semibold text-gray-900">
              {gift.name || "Untitled gift"}
            </Text>
          )}
        </View>
        <View className="flex-row flex-wrap justify-end gap-1">
          {changeTag === "new" && <Badge label="New" variant="success" size="sm" />}
          {changeTag === "modified" && (
            <Badge label="Recently Modified" variant="purple" size="sm" />
          )}
          {gift.priority && (
            <Badge
              label={gift.priority.charAt(0).toUpperCase() + gift.priority.slice(1)}
              variant={PRIORITY_VARIANT[gift.priority]}
              size="sm"
            />
          )}
        </View>
      </View>

      <View className="flex-row flex-wrap gap-x-3 gap-y-1">
        {gift.gift_date && (
          <Text className="text-xs text-gray-400">📅 {formatDateSlash(gift.gift_date)}</Text>
        )}
        {gift.price != null && (
          <Text className="text-xs font-semibold text-gray-600">{formatPrice(gift.price)}</Text>
        )}
        {gift.store && <Text className="text-xs text-gray-500">🏬 {gift.store}</Text>}
        {gift.color_material && (
          <Text className="text-xs text-gray-500">🎨 {gift.color_material}</Text>
        )}
        {gift.size && <Text className="text-xs text-gray-500">📏 {gift.size}</Text>}
      </View>

      {showBought && (
        <View className="mt-2">
          <Badge label={boughtLabel} variant="success" size="sm" />
        </View>
      )}

      {orphan && (
        <View className="mt-2 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2">
          <Text className="text-xs text-gray-600">
            ⚠️ This item was deleted from the list. It still counts toward your total.
          </Text>
        </View>
      )}

      {storeHint && (
        <View className="mt-2 bg-amber-50 border border-amber-200 rounded-xl px-3 py-2">
          <Text className="text-xs text-amber-800">💡 {storeHint}</Text>
        </View>
      )}

      <View className="mt-3 pt-2 border-t border-gray-100 flex-row flex-wrap gap-2">
        {/* In Received, the only step back is unchecking Received. */}
        {canMarkBought && !received && (
          <TouchableOpacity
            onPress={() => onMarkBought(gift, !isBought)}
            className={`px-3 py-1.5 rounded-full border ${
              isBought
                ? "bg-green-50 border-green-200"
                : "bg-white border-gray-200"
            }`}
          >
            <Text
              className={`text-xs font-semibold ${
                isBought ? "text-green-700" : "text-gray-700"
              }`}
            >
              {isBought ? "✓ Bought" : "Mark Bought"}
            </Text>
          </TouchableOpacity>
        )}
        {purchase && (
          <TouchableOpacity
            onPress={() => onToggleReceived(gift, !received)}
            className={`px-3 py-1.5 rounded-full border ${
              received ? "bg-blue-50 border-blue-200" : "bg-white border-gray-200"
            }`}
          >
            <Text className={`text-xs font-semibold ${received ? "text-blue-700" : "text-gray-700"}`}>
              {received ? "☑ Received" : "☐ Received?"}
            </Text>
          </TouchableOpacity>
        )}
        {!orphan && (
          <>
            <TouchableOpacity onPress={() => onEdit(gift)} className="px-3 py-1.5">
              <Text className="text-xs text-gray-500">Edit</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => onDelete(gift)} className="px-3 py-1.5">
              <Text className="text-xs text-red-400">Delete</Text>
            </TouchableOpacity>
          </>
        )}
      </View>
    </Card>
  );
}

export default function GiftsScreen() {
  const { household, members } = useHouseholdStore();
  const { user } = useAuthStore();
  const currentMember = members.find((m) => m.user_id === user?.id);

  const { data: gifts = [], isLoading } = useGifts(household?.id);
  // "New" / "Recently Modified" badges — this visit only (see useGiftChanges).
  const { tags: changeTags } = useGiftChanges(gifts, currentMember?.id);
  const { refreshing, onRefresh } = useAppRefresh();
  const createGift = useCreateGift();
  const updateGift = useUpdateGift();
  const markBought = useMarkGiftBought();
  const markSetBought = useMarkGiftSetBought();
  const moveGiftSet = useMoveGiftSetToList();
  const deleteGift = useDeleteGift();
  const clearHolidays = useClearGiftHolidays();
  const { data: purchases = [] } = useMyGiftPurchases(household?.id);
  const { data: giftAlerts = [] } = useGiftAlerts(household?.id);
  const { data: budgets = [] } = useGiftBudgets(household?.id);
  const buyGifts = useBuyGifts();
  const unbuyGifts = useUnbuyGifts();
  const updatePurchase = useUpdateGiftPurchase();
  const dismissAlerts = useDismissGiftAlerts();
  const upsertBudget = useUpsertGiftBudget();
  const deleteBudget = useDeleteGiftBudget();

  // Budget dialog
  const [budgetModal, setBudgetModal] = useState<{ holiday: GiftHoliday; amount: string } | null>(null);

  // ── Private purchases (only the viewer's own rows ever arrive, via RLS) ──
  // gift id → my purchase. Orphans (gift deleted) are keyed by a synthetic id.
  const purchaseByGiftId = useMemo(() => {
    const map = new Map<string, GiftPurchase>();
    for (const p of purchases) {
      if (currentMember && p.buyer_member_id !== currentMember.id) continue;
      map.set(p.gift_id ?? ORPHAN_PREFIX + p.id, p);
    }
    return map;
  }, [purchases, currentMember]);
  const purchaseFor = (g: Gift) => purchaseByGiftId.get(g.id) ?? null;
  const isOrphan = (g: Gift) => g.id.startsWith(ORPHAN_PREFIX);

  // Gifts as the viewer sees them: anything I've Cleared is hidden from me
  // (it stays on everyone else's list), and purchases whose gift was deleted
  // are shown from their snapshot.
  const listGifts = useMemo<Gift[]>(() => {
    const live = gifts.filter((g) => {
      const p = purchaseByGiftId.get(g.id);
      return !(p && p.cleared_at != null);
    });
    const orphans: Gift[] = [];
    for (const [key, p] of purchaseByGiftId) {
      if (!key.startsWith(ORPHAN_PREFIX) || p.cleared_at != null) continue;
      orphans.push({
        id: key,
        household_id: p.household_id,
        recipient_member_id: p.recipient_member_id,
        added_by_member_id: null,
        name: p.gift_name,
        gift_date: null,
        priority: null,
        store: null,
        price: p.gift_price,
        color_material: null,
        size: null,
        link: null,
        bought: false,
        bought_by_member_id: null,
        bought_at: null,
        totals_cleared_at: null,
        holiday: null,
        set_name: null,
        created_at: p.created_at,
        updated_at: null,
        updated_by_member_id: null,
      } as Gift);
    }
    return [...live, ...orphans];
  }, [gifts, purchaseByGiftId]);

  // A purchase's price: the live gift price, or the snapshot once it's deleted.
  const giftById = useMemo(() => new Map(gifts.map((g) => [g.id, g])), [gifts]);
  const purchasePrice = (p: GiftPurchase): number | null => {
    const live = p.gift_id ? giftById.get(p.gift_id) : undefined;
    const price = live ? live.price : p.gift_price;
    return price == null ? null : Number(price);
  };

  // Filter / sort state — recipient + sort + panel state persist across sessions;
  // search query is intentionally session-only (cleared on app close).
  const recipientFilter = useGiftFilterStore((s) => s.recipientFilter);
  const setRecipientFilter = useGiftFilterStore((s) => s.setRecipientFilter);
  const sortMode = useGiftFilterStore((s) => s.sortMode);
  const setSortMode = useGiftFilterStore((s) => s.setSortMode);
  const filtersOpen = useGiftFilterStore((s) => s.filtersOpen);
  const setFiltersOpen = useGiftFilterStore((s) => s.setFiltersOpen);
  const [searchQuery, setSearchQuery] = useState("");
  const giftActiveFilterCount = (recipientFilter !== null ? 1 : 0) + (sortMode !== "priority" ? 1 : 0);

  // Set "buy together" mark-bought prompt (Feature 2)
  const [setBoughtPrompt, setSetBoughtPrompt] = useState<{
    gift: Gift;
    bought: boolean;
    setName: string;
    recipientId: string | null;
    count: number;
    /** Set items in the same page section as `gift` (what "whole set" acts on). */
    gifts: Gift[];
  } | null>(null);

  // Holiday pop-up shown when a person-list gift (or set) is marked Bought.
  const [holidayPrompt, setHolidayPrompt] = useState<
    | { kind: "one"; gift: Gift }
    | { kind: "set"; gifts: Gift[]; count: number }
    | null
  >(null);

  // Clear modal: which holidays to clear (multi-select).
  const [showClearModal, setShowClearModal] = useState(false);
  const [clearSelection, setClearSelection] = useState<string[]>([]);

  // New gift modal
  const [showNewModal, setShowNewModal] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDate, setNewDate] = useState(() => new Date().toISOString().split("T")[0]);
  const [newPriority, setNewPriority] = useState<GiftPriority | null>(null);
  const [newRecipient, setNewRecipient] = useState<string | null>(null);
  const [newStore, setNewStore] = useState("");
  const [newPrice, setNewPrice] = useState("");
  const [newColor, setNewColor] = useState("");
  const [newSize, setNewSize] = useState("");
  const [newLink, setNewLink] = useState("");
  const [newSetName, setNewSetName] = useState("");
  // Id of the row the new-gift draft was inserted as. A ref (not state) so the
  // very next save sees it synchronously — with state, a save that fired before
  // the re-render still saw null and inserted a second copy of the gift.
  const newGiftDraftIdRef = useRef<string | null>(null);

  // Auto-save: create draft once name is non-empty, then update that row as user edits.
  const newGiftAutosave = useAutoSave({
    enabled: showNewModal && !!household && !!currentMember,
    value: { newName, newDate, newPriority, newRecipient, newStore, newPrice, newColor, newSize, newLink, newSetName },
    initialValue: { newName: "", newDate: "", newPriority: null as GiftPriority | null, newRecipient: null as string | null, newStore: "", newPrice: "", newColor: "", newSize: "", newLink: "", newSetName: "" },
    canSave: (v) => (v.newName.trim().length > 0) && !!household && !!currentMember,
    onSave: async (v) => {
      if (!household || !currentMember) return;
      const recipientId = v.newRecipient === HOME_LIST_ID ? null : (v.newRecipient ?? currentMember.id);
      const payload = {
        name: v.newName.trim() || null,
        gift_date: v.newDate || null,
        priority: v.newPriority,
        store: v.newStore.trim() || null,
        price: v.newPrice.trim() ? Number(v.newPrice) : null,
        color_material: v.newColor.trim() || null,
        size: v.newSize.trim() || null,
        link: v.newLink.trim() ? normalizeUrl(v.newLink) : null,
        set_name: v.newSetName.trim() || null,
      } as const;
      const draftId = newGiftDraftIdRef.current;
      if (draftId) {
        await updateGift.mutateAsync({
          id: draftId,
          householdId: household.id,
          updates: { ...payload, recipient_member_id: recipientId } as any,
        });
      } else {
        const created = await createGift.mutateAsync({
          household_id: household.id,
          recipient_member_id: recipientId,
          added_by_member_id: currentMember.id,
          ...payload,
        });
        newGiftDraftIdRef.current = (created as any).id;
      }
    },
  });

  // Edit modal
  const [editingGift, setEditingGift] = useState<Gift | null>(null);
  const [editRecipient, setEditRecipient] = useState<string>(""); // member id or HOME_LIST_ID
  // When moving a set member to another list, ask whether to move just it or the set.
  const [moveListPrompt, setMoveListPrompt] = useState<{
    targetChip: string;
    targetLabel: string;
    setName: string;
    count: number;
  } | null>(null);
  const [editName, setEditName] = useState("");
  const [editDate, setEditDate] = useState("");
  const [editPriority, setEditPriority] = useState<GiftPriority | null>(null);
  const [editStore, setEditStore] = useState("");
  const [editPrice, setEditPrice] = useState("");
  const [editColor, setEditColor] = useState("");
  const [editSize, setEditSize] = useState("");
  const [editLink, setEditLink] = useState("");
  const [editSetName, setEditSetName] = useState("");
  const [editHoliday, setEditHoliday] = useState<GiftHoliday | null>(null);
  const giftEditInitialRef = useRef({ name: "", date: "", priority: null as GiftPriority | null, store: "", price: "", color: "", size: "", link: "", setName: "" });

  const giftEditAutosave = useAutoSave({
    enabled: !!editingGift && !!household,
    value: { name: editName, date: editDate, priority: editPriority, store: editStore, price: editPrice, color: editColor, size: editSize, link: editLink, setName: editSetName },
    initialValue: giftEditInitialRef.current,
    canSave: (_v) => true,
    onSave: async (v) => {
      if (!editingGift || !household) return;
      await updateGift.mutateAsync({
        id: editingGift.id,
        householdId: household.id,
        updates: {
          name: v.name.trim() || null,
          gift_date: v.date || null,
          priority: v.priority,
          store: v.store.trim() || null,
          price: v.price.trim() ? Number(v.price) : null,
          color_material: v.color.trim() || null,
          size: v.size.trim() || null,
          link: v.link.trim() ? normalizeUrl(v.link) : null,
          set_name: v.setName.trim() || null,
        },
      });
    },
  });

  const resetNewForm = () => {
    setNewName("");
    setNewDate(new Date().toISOString().split("T")[0]);
    setNewPriority(null);
    setNewRecipient(null);
    setNewStore("");
    setNewPrice("");
    setNewColor("");
    setNewSize("");
    setNewLink("");
    setNewSetName("");
    newGiftDraftIdRef.current = null;
  };

  // Running total for current user (what they've spent across all recipients,
  // excluding items already cleared).
  // Shared Home-list items read from `gifts`; person-list items from your
  // private `gift_purchases` (migration 066). Bought + Received both count.
  const myRunningTotal = useMemo(() => {
    if (!currentMember) return 0;
    const home = gifts
      .filter(
        (g) =>
          g.bought &&
          g.bought_by_member_id === currentMember.id &&
          g.totals_cleared_at == null &&
          g.price != null
      )
      .reduce((sum, g) => sum + Number(g.price), 0);
    const personal = purchases
      .filter((p) => p.buyer_member_id === currentMember.id && p.cleared_at == null)
      .reduce((sum, p) => sum + (purchasePrice(p) ?? 0), 0);
    return home + personal;
  }, [gifts, purchases, currentMember, giftById]);

  // The current user's running total split by holiday (UNTAGGED_KEY = no holiday,
  // which includes the Home list). Drives the breakdown line and Clear modal.
  const myTotalsByHoliday = useMemo(() => {
    const out: Record<string, number> = {};
    if (!currentMember) return out;
    for (const g of gifts) {
      if (!g.bought || g.bought_by_member_id !== currentMember.id) continue;
      if (g.totals_cleared_at != null || g.price == null) continue;
      const key = g.holiday ?? UNTAGGED_KEY;
      out[key] = (out[key] ?? 0) + Number(g.price);
    }
    for (const p of purchases) {
      if (p.buyer_member_id !== currentMember.id || p.cleared_at != null) continue;
      const price = purchasePrice(p);
      if (price == null) continue;
      const key = p.holiday ?? UNTAGGED_KEY;
      out[key] = (out[key] ?? 0) + price;
    }
    return out;
  }, [gifts, purchases, currentMember, giftById]);

  const budgetByHoliday = useMemo(() => {
    const map = new Map<GiftHoliday, (typeof budgets)[number]>();
    for (const b of budgets) {
      if (currentMember && b.member_id !== currentMember.id) continue;
      map.set(b.holiday, b);
    }
    return map;
  }, [budgets, currentMember]);

  const openBudgetModal = (holiday?: GiftHoliday) => {
    const pick =
      holiday ??
      (budgetByHoliday.size > 0
        ? HOLIDAY_OPTIONS.find((o) => budgetByHoliday.has(o.value))!.value
        : "christmas");
    const existing = budgetByHoliday.get(pick);
    setBudgetModal({ holiday: pick, amount: existing ? String(Number(existing.amount)) : "" });
  };

  const handleSaveBudget = async () => {
    if (!budgetModal || !household || !currentMember) return;
    const amount = Number(budgetModal.amount.replace(/[$,\s]/g, ""));
    if (!Number.isFinite(amount) || amount <= 0) {
      showAlert("Enter an amount", "The budget must be a number greater than $0.");
      return;
    }
    try {
      await upsertBudget.mutateAsync({
        householdId: household.id,
        memberId: currentMember.id,
        holiday: budgetModal.holiday,
        amount: Math.round(amount * 100) / 100,
      });
      setBudgetModal(null);
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleDeleteBudget = () => {
    if (!budgetModal || !household) return;
    const existing = budgetByHoliday.get(budgetModal.holiday);
    if (!existing) return;
    showConfirm(
      `Delete ${HOLIDAY_LABEL[budgetModal.holiday]} budget?`,
      "Your spending stays the same — only the budget is removed.",
      async () => {
        try {
          await deleteBudget.mutateAsync({ householdId: household.id, budgetId: existing.id });
          setBudgetModal(null);
        } catch (e: any) {
          showAlert("Error", e.message);
        }
      },
      true
    );
  };

  // Apply recipient filter (HOME_LIST_ID matches gifts with null recipient) + search
  const visibleGifts = useMemo(() => {
    let base =
      recipientFilter === HOME_LIST_ID
        ? listGifts.filter((g) => g.recipient_member_id == null)
        : recipientFilter
        ? listGifts.filter((g) => g.recipient_member_id === recipientFilter)
        : listGifts;
    if (searchQuery.trim()) {
      base = base.filter((g) => {
        const recipientName = g.recipient_member_id == null
          ? "Home"
          : members.find((m) => m.id === g.recipient_member_id)?.display_name;
        const buyerName = g.bought_by_member_id
          ? members.find((m) => m.id === g.bought_by_member_id)?.display_name
          : null;
        return matchesQuery(
          searchQuery,
          g.name,
          g.store,
          g.color_material,
          g.size,
          g.priority,
          g.price,
          recipientName,
          buyerName,
        );
      });
    }
    const sorted = [...base];
    if (sortMode === "priority") {
      sorted.sort((a, b) => {
        const ra = a.priority ? PRIORITY_RANK[a.priority] : 99;
        const rb = b.priority ? PRIORITY_RANK[b.priority] : 99;
        if (ra !== rb) return ra - rb;
        return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
      });
    } else if (sortMode === "price") {
      sorted.sort((a, b) => {
        const pa = a.price == null ? -Infinity : Number(a.price);
        const pb = b.price == null ? -Infinity : Number(b.price);
        return pb - pa;
      });
    } else if (sortMode === "date_added") {
      sorted.sort((a, b) => {
        // Sort by gift_date (oldest → newest). Items without a gift_date fall to the end.
        if (!a.gift_date && !b.gift_date) return 0;
        if (!a.gift_date) return 1;
        if (!b.gift_date) return -1;
        return a.gift_date.localeCompare(b.gift_date);
      });
    } else if (sortMode === "date_added_newest") {
      sorted.sort((a, b) => {
        // Newest → oldest by gift_date (defaults to the day it was added).
        // Same day: most recently created first. No gift_date: to the end.
        if (a.gift_date !== b.gift_date) {
          if (!a.gift_date) return 1;
          if (!b.gift_date) return -1;
          return b.gift_date.localeCompare(a.gift_date);
        }
        return new Date(b.created_at ?? 0).getTime() - new Date(a.created_at ?? 0).getTime();
      });
    } else if (sortMode === "store") {
      sorted.sort((a, b) => {
        const sa = (a.store ?? "").toLowerCase();
        const sb = (b.store ?? "").toLowerCase();
        if (!sa && !sb) return 0;
        if (!sa) return 1;
        if (!sb) return -1;
        return sa.localeCompare(sb);
      });
    }
    return sorted;
  }, [listGifts, recipientFilter, sortMode, searchQuery, members]);

  // Group visible gifts into render units: standalone cards, or "sets" of 2+
  // items that share a set name within the same list (Feature 2).
  const setKeyOf = (g: Gift) =>
    `${g.recipient_member_id ?? "home"}::${(g.set_name ?? "").trim().toLowerCase()}`;
  type RenderUnit =
    | { type: "single"; gift: Gift }
    | { type: "set"; key: string; setName: string; recipientId: string | null; gifts: Gift[] };
  const buildUnits = (list: Gift[]): RenderUnit[] => {
    const units: RenderUnit[] = [];
    const seen = new Set<string>();
    for (const g of list) {
      if (g.set_name && g.set_name.trim()) {
        const key = setKeyOf(g);
        if (seen.has(key)) continue;
        seen.add(key);
        const groupGifts = list.filter(
          (x) => x.set_name && x.set_name.trim() && setKeyOf(x) === key
        );
        if (groupGifts.length >= 2) {
          units.push({
            type: "set",
            key,
            setName: g.set_name.trim(),
            recipientId: g.recipient_member_id ?? null,
            gifts: groupGifts,
          });
          continue;
        }
      }
      units.push({ type: "single", gift: g });
    }
    return units;
  };

  // Page sections, per viewer. Home-list items always stay in the top section
  // (their shared bought badge is unchanged). Person-list items move to Bought /
  // Received only for the member who bought them.
  type SectionKey = "open" | "bought" | "received";
  const sectionOf = (g: Gift): SectionKey => {
    const p = purchaseFor(g);
    if (!p) return "open";
    return p.received_at ? "received" : "bought";
  };
  const sections = useMemo(() => {
    const by: Record<SectionKey, Gift[]> = { open: [], bought: [], received: [] };
    for (const g of visibleGifts) by[sectionOf(g)].push(g);
    return ([
      { key: "open", title: "Not Yet Bought", units: buildUnits(by.open), count: by.open.length },
      { key: "bought", title: "Bought", units: buildUnits(by.bought), count: by.bought.length },
      { key: "received", title: "Received", units: buildUnits(by.received), count: by.received.length },
    ] as const).filter((sec) => sec.count > 0);
  }, [visibleGifts, purchaseByGiftId]);

  // Build store → [{ gift, recipientId }] index for cross-list hints.
  // Groups all household gifts by normalized store name.
  const storeIndex = useMemo(() => {
    const map = new Map<string, Gift[]>();
    for (const g of gifts) {
      if (!g.store) continue;
      const key = g.store.trim().toLowerCase();
      if (!key) continue;
      const arr = map.get(key) ?? [];
      arr.push(g);
      map.set(key, arr);
    }
    return map;
  }, [gifts]);

  // For a given gift, produce a hint about other items from the same store
  // that sit on a *different* recipient's list. Returns null if nothing to show.
  const buildStoreHint = (gift: Gift): string | null => {
    if (!gift.store) return null;
    const key = gift.store.trim().toLowerCase();
    const peers = (storeIndex.get(key) ?? []).filter(
      (g) => g.id !== gift.id && g.recipient_member_id !== gift.recipient_member_id
    );
    if (peers.length === 0) return null;
    // Group peers by list label
    const byList = new Map<string, string[]>();
    for (const p of peers) {
      const label =
        p.recipient_member_id == null
          ? "the Home list"
          : p.recipient_member_id === currentMember?.id
          ? "your list"
          : `${members.find((m) => m.id === p.recipient_member_id)?.display_name ?? "someone"}'s list`;
      const arr = byList.get(label) ?? [];
      arr.push(p.name || "Untitled");
      byList.set(label, arr);
    }
    const parts = Array.from(byList.entries()).map(
      ([label, names]) => `${names.slice(0, 3).join(", ")}${names.length > 3 ? "…" : ""} on ${label}`
    );
    return `${gift.store} also has ${parts.join(" and ")} from this store.`;
  };

  const handleCreate = async () => {
    if (!household || !currentMember) return;
    try {
      await newGiftAutosave.flush();
      setShowNewModal(false);
      resetNewForm();
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleCloseNew = async () => {
    try { await newGiftAutosave.flush(); } catch (_) {}
    setShowNewModal(false);
    resetNewForm();
  };

  const openEdit = (gift: Gift) => {
    const initial = {
      name: gift.name ?? "",
      date: gift.gift_date ?? "",
      priority: gift.priority,
      store: gift.store ?? "",
      price: gift.price != null ? String(gift.price) : "",
      color: gift.color_material ?? "",
      size: gift.size ?? "",
      link: gift.link ?? "",
      setName: gift.set_name ?? "",
    };
    giftEditInitialRef.current = initial;
    setEditingGift(gift);
    setEditRecipient(gift.recipient_member_id == null ? HOME_LIST_ID : gift.recipient_member_id);
    setEditName(initial.name);
    setEditDate(initial.date);
    setEditPriority(initial.priority);
    setEditStore(initial.store);
    setEditPrice(initial.price);
    setEditColor(initial.color);
    setEditSize(initial.size);
    setEditLink(initial.link);
    setEditSetName(initial.setName);
    // "Bought for" chips edit your private purchase, not the shared gift.
    setEditHoliday(purchaseFor(gift)?.holiday ?? null);
  };

  const handleSaveEdit = async () => {
    if (!editingGift || !household) return;
    try {
      await giftEditAutosave.flush();
      setEditingGift(null);
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleCloseEdit = async () => {
    try { await giftEditAutosave.flush(); } catch (_) {}
    setEditingGift(null);
  };

  // Distinct set names already used on a given list (recipient), canonical casing.
  const setNamesForList = (recipientId: string | null): string[] => {
    const seen = new Map<string, string>();
    for (const g of gifts) {
      if (g.recipient_member_id !== recipientId) continue;
      const s = (g.set_name ?? "").trim();
      if (!s) continue;
      const lower = s.toLowerCase();
      if (!seen.has(lower)) seen.set(lower, s);
    }
    return Array.from(seen.values());
  };

  const newListRecipientId =
    newRecipient === HOME_LIST_ID ? null : (newRecipient ?? currentMember?.id ?? null);
  const newSetSuggestions = useMemo(
    () => setNamesForList(newListRecipientId),
    [gifts, newListRecipientId]
  );

  const editListRecipientId = editRecipient === HOME_LIST_ID ? null : (editRecipient || null);
  const editSetSuggestions = useMemo(
    () => setNamesForList(editListRecipientId),
    [gifts, editListRecipientId]
  );

  // Perform the actual list move for the gift being edited.
  const doMoveEditList = async (targetChip: string, scope: "one" | "all") => {
    if (!editingGift || !household) return;
    const target = targetChip === HOME_LIST_ID ? null : targetChip;
    try {
      if (scope === "all") {
        await moveGiftSet.mutateAsync({
          householdId: household.id,
          fromRecipientId: editingGift.recipient_member_id,
          setName: (editingGift.set_name ?? "").trim(),
          toRecipientId: target,
        });
      } else {
        await updateGift.mutateAsync({
          id: editingGift.id,
          householdId: household.id,
          updates: { recipient_member_id: target } as Partial<Gift>,
        });
      }
      setEditRecipient(targetChip);
      setEditingGift((prev) => (prev ? { ...prev, recipient_member_id: target } : prev));
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  // Tapping a list chip in the Edit modal. If the gift belongs to a set (2+ items
  // sharing set_name on its current list), ask whether to move just it or the set.
  const handleEditListChange = (targetChip: string) => {
    if (!editingGift) return;
    const currentChip =
      editingGift.recipient_member_id == null ? HOME_LIST_ID : editingGift.recipient_member_id;
    if (targetChip === currentChip) return;
    const origSet = (editingGift.set_name ?? "").trim();
    const setMembers = origSet
      ? gifts.filter(
          (g) =>
            g.recipient_member_id === editingGift.recipient_member_id &&
            (g.set_name ?? "").trim().toLowerCase() === origSet.toLowerCase()
        )
      : [];
    if (setMembers.length >= 2) {
      const label =
        targetChip === HOME_LIST_ID
          ? "🏠 Home (shared)"
          : members.find((m) => m.id === targetChip)?.display_name ?? "another list";
      setMoveListPrompt({
        targetChip,
        targetLabel: label,
        setName: origSet,
        count: setMembers.length,
      });
    } else {
      doMoveEditList(targetChip, "one");
    }
  };

  const isHomeGift = (g: Gift) => g.recipient_member_id == null && !isOrphan(g);

  // Undo "Bought" for person-list gifts: delete my private purchase rows.
  const unbuy = async (list: Gift[]) => {
    if (!household) return;
    const ids = list.map((g) => purchaseFor(g)?.id).filter((x): x is string => !!x);
    await unbuyGifts.mutateAsync({ householdId: household.id, purchaseIds: ids });
  };

  const handleMarkBought = async (gift: Gift, bought: boolean) => {
    if (!household || !currentMember) return;
    // Person-list gifts ask which holiday they're for first; Home list doesn't.
    if (bought && !isHomeGift(gift)) {
      setHolidayPrompt({ kind: "one", gift });
      return;
    }
    if (!bought && isOrphan(gift)) {
      showConfirm(
        "Remove this purchase?",
        `"${gift.name || "This gift"}" was deleted from the list. Removing it also takes it out of your total.`,
        () => unbuy([gift]).catch((e: any) => showAlert("Error", e.message)),
        true
      );
      return;
    }
    try {
      if (isHomeGift(gift)) {
        await markBought.mutateAsync({
          id: gift.id,
          householdId: household.id,
          buyerId: currentMember.id,
          bought,
        });
      } else {
        await unbuy([gift]);
      }
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleToggleReceived = async (gift: Gift, received: boolean) => {
    if (!household) return;
    const p = purchaseFor(gift);
    if (!p) return;
    try {
      await updatePurchase.mutateAsync({
        householdId: household.id,
        purchaseId: p.id,
        updates: { received_at: received ? new Date().toISOString() : null },
      });
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handlePickHoliday = async (holiday: GiftHoliday) => {
    if (!holidayPrompt || !household || !currentMember) return;
    const p = holidayPrompt;
    setHolidayPrompt(null);
    try {
      await buyGifts.mutateAsync({
        householdId: household.id,
        buyerId: currentMember.id,
        gifts: p.kind === "set" ? p.gifts : [p.gift],
        holiday,
      });
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  const handleConfirmSetBought = async (scope: "all" | "one") => {
    if (!setBoughtPrompt || !household || !currentMember) return;
    const p = setBoughtPrompt;
    const homeSet = p.recipientId == null;
    // Marking a person-list set bought → ask for the holiday next.
    if (p.bought && !homeSet) {
      setSetBoughtPrompt(null);
      setHolidayPrompt(
        scope === "all"
          ? { kind: "set", gifts: p.gifts, count: p.gifts.length }
          : { kind: "one", gift: p.gift }
      );
      return;
    }
    try {
      if (!homeSet) {
        await unbuy(scope === "all" ? p.gifts : [p.gift]);
      } else if (scope === "all") {
        await markSetBought.mutateAsync({
          householdId: household.id,
          recipientMemberId: p.recipientId,
          setName: p.setName,
          buyerId: currentMember.id,
          bought: p.bought,
        });
      } else {
        await markBought.mutateAsync({
          id: p.gift.id,
          householdId: household.id,
          buyerId: currentMember.id,
          bought: p.bought,
        });
      }
      setSetBoughtPrompt(null);
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  // Edit modal "Bought for" chips: change the holiday on MY purchase.
  const handleEditHoliday = async (holiday: GiftHoliday | null) => {
    if (!editingGift || !household) return;
    const p = purchaseFor(editingGift);
    if (!p) return;
    setEditHoliday(holiday);
    try {
      await updatePurchase.mutateAsync({ householdId: household.id, purchaseId: p.id, updates: { holiday } });
    } catch (e: any) {
      showAlert("Error", e.message);
    }
  };

  // Per-gift display flags shared by standalone cards and set members.
  const giftCardFlags = (g: Gift) => {
    const isHomeList = g.recipient_member_id == null;
    const viewerIsRecipient = g.recipient_member_id === currentMember?.id;
    const buyer = members.find((m) => m.id === g.bought_by_member_id);
    return {
      isHomeList,
      canSeeBought: isHomeList || !viewerIsRecipient,
      canMarkBought: isHomeList || !viewerIsRecipient,
      buyerName: buyer?.display_name ?? null,
    };
  };

  const handleDelete = (gift: Gift) => {
    if (!household) return;
    const mine = purchaseFor(gift);
    showConfirm(
      "Delete gift?",
      `"${gift.name || "This gift"}" will be removed${
        mine ? " from the list, your Bought section and your total" : ""
      }.`,
      () =>
        deleteGift.mutate(
          { id: gift.id, householdId: household.id, myPurchaseId: mine?.id ?? null },
          { onError: (e: any) => showAlert("Error", e.message) }
        ),
      true
    );
  };

  const openClearModal = () => {
    setClearSelection([]);
    setShowClearModal(true);
  };

  const toggleClearSelection = (key: string) =>
    setClearSelection((prev) =>
      prev.includes(key) ? prev.filter((k) => k !== key) : [...prev, key]
    );

  const handleConfirmClear = () => {
    if (!household || !currentMember || clearSelection.length === 0) return;
    const holidays = clearSelection.filter((k) => k !== UNTAGGED_KEY) as GiftHoliday[];
    const includeUntagged = clearSelection.includes(UNTAGGED_KEY);
    const names = [
      ...holidays.map((h) => HOLIDAY_LABEL[h]),
      ...(includeUntagged ? ["No holiday / Home list"] : []),
    ].join(", ");
    const detail = [
      holidays.length > 0
        ? "Your bought and received gifts for these holidays are removed from your sections and your total. Nothing changes on anyone else's list until the holiday's auto-clear."
        : null,
      includeUntagged
        ? "Your bought items with no holiday are removed from your view and total. Bought Home-list items are zeroed from the totals but stay on the list."
        : null,
    ]
      .filter(Boolean)
      .join(" ");
    showConfirm(
      `Clear ${names}?`,
      detail,
      () => {
        clearHolidays.mutate(
          { householdId: household.id, buyerId: currentMember.id, holidays, includeUntagged },
          { onError: (e: any) => showAlert("Error", e.message) }
        );
        setShowClearModal(false);
      },
      true
    );
  };

  return (
    <SafeAreaView className="flex-1 bg-[#BACAFF]" edges={["top"]}>
      <AppHeader compact />
      <View className="px-4 py-3 flex-row items-center">
        <View className="flex-1">
          <Text className="text-xl font-bold text-gray-900">Gifts</Text>
          <Text className="text-xs text-gray-700">
            Shared wish lists and gift tracking.
          </Text>
        </View>
        <TouchableOpacity
          onPress={() => setShowNewModal(true)}
          className="bg-blue-600 rounded-full px-4 py-2"
        >
          <Text className="text-white text-sm font-semibold">+ New</Text>
        </TouchableOpacity>
      </View>

      <View className="px-4 pb-1">
        <SearchBar
          value={searchQuery}
          onChangeText={setSearchQuery}
          placeholder="Search gifts..."
        />
      </View>

      {/* Private alerts: someone else changed or deleted a gift you bought */}
      {giftAlerts.length > 0 && household && (
        <View className="px-4 pb-2">
          <View className="bg-amber-50 border border-amber-300 rounded-2xl p-3">
            <View className="flex-row items-center justify-between mb-1">
              <Text className="text-sm font-semibold text-amber-900">🔔 Changes to gifts you bought</Text>
              <TouchableOpacity
                onPress={() =>
                  dismissAlerts.mutate({ householdId: household.id, alertIds: giftAlerts.map((a) => a.id) })
                }
              >
                <Text className="text-xs font-semibold text-amber-700">Dismiss all</Text>
              </TouchableOpacity>
            </View>
            {giftAlerts.map((a) => (
              <View key={a.id} className="flex-row items-start mt-1.5">
                <Text className="flex-1 text-xs text-amber-900 mr-2">{alertMessage(a)}</Text>
                <TouchableOpacity
                  onPress={() => dismissAlerts.mutate({ householdId: household.id, alertIds: [a.id] })}
                  className="px-1"
                >
                  <Text className="text-xs text-amber-600">✕</Text>
                </TouchableOpacity>
              </View>
            ))}
          </View>
        </View>
      )}

      {/* Running total + budgets + clear */}
      {currentMember && (
        <View className="px-4 pb-2">
          <Card className="flex-row items-start justify-between">
            <View className="flex-1 mr-2">
              <Text className="text-xs text-gray-400 uppercase tracking-wider">
                Your total spent
              </Text>
              <View className="flex-row items-center flex-wrap gap-2 mt-1">
                <Text className="text-xl font-bold text-gray-900">
                  ${myRunningTotal.toFixed(2)}
                </Text>
                <TouchableOpacity
                  onPress={() => openBudgetModal()}
                  className="px-3 py-1 rounded-full bg-blue-50 border border-blue-200"
                >
                  <Text className="text-xs font-semibold text-blue-700">
                    {budgetByHoliday.size > 0 ? "Edit Budget" : "Create Budget"}
                  </Text>
                </TouchableOpacity>
              </View>
              {/* One line per budget: that holiday's spend vs. its budget. */}
              {HOLIDAY_OPTIONS.filter((o) => budgetByHoliday.has(o.value)).map((o) => {
                const budget = Number(budgetByHoliday.get(o.value)!.amount);
                const spent = myTotalsByHoliday[o.value] ?? 0;
                return (
                  <TouchableOpacity key={o.value} onPress={() => openBudgetModal(o.value)} className="mt-1">
                    <Text className="text-sm text-gray-600">
                      {o.emoji} {o.label}{" "}
                      <Text className={`font-bold ${budgetColorClass(spent, budget)}`}>
                        ${spent.toFixed(2)}
                      </Text>
                      <Text className="text-gray-500"> / ${budget.toFixed(2)}</Text>
                    </Text>
                  </TouchableOpacity>
                );
              })}
              {/* Holidays without a budget keep the compact breakdown line. */}
              {(() => {
                const parts = [
                  ...HOLIDAY_OPTIONS.filter(
                    (o) => myTotalsByHoliday[o.value] != null && !budgetByHoliday.has(o.value)
                  ).map((o) => `${o.emoji} $${myTotalsByHoliday[o.value].toFixed(2)}`),
                  ...(myTotalsByHoliday[UNTAGGED_KEY] != null
                    ? [`No holiday $${myTotalsByHoliday[UNTAGGED_KEY].toFixed(2)}`]
                    : []),
                ];
                return parts.length > 0 ? (
                  <Text className="text-xs text-gray-500 mt-0.5">{parts.join(" · ")}</Text>
                ) : null;
              })()}
            </View>
            <TouchableOpacity
              onPress={openClearModal}
              className="px-3 py-1.5 rounded-full bg-white border border-gray-200"
            >
              <Text className="text-xs font-semibold text-gray-700">Clear</Text>
            </TouchableOpacity>
          </Card>
        </View>
      )}

      {/* Filters button */}
      <View className="px-4 pt-2">
        <TouchableOpacity
          onPress={() => setFiltersOpen((v) => !v)}
          className="flex-row items-center self-start gap-2 px-3 py-1.5 rounded-full bg-white border border-gray-300"
        >
          <Text className="text-xs font-semibold text-gray-700">Filters</Text>
          {giftActiveFilterCount > 0 && (
            <View className="bg-blue-600 rounded-full min-w-[18px] h-[18px] items-center justify-center px-1">
              <Text className="text-white text-[10px] font-bold">{giftActiveFilterCount}</Text>
            </View>
          )}
          <Text className="text-gray-500 text-xs">{filtersOpen ? "˅" : "›"}</Text>
        </TouchableOpacity>
      </View>

      {filtersOpen && (<>
      {/* Recipient filter */}
      <View className="px-4 py-2">
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <TouchableOpacity
            onPress={() => setRecipientFilter(null)}
            className={`px-3 py-1.5 rounded-full border mr-2 ${
              recipientFilter === null
                ? "bg-blue-600 border-blue-600"
                : "bg-white border-gray-200"
            }`}
          >
            <Text
              className={`text-xs font-semibold ${
                recipientFilter === null ? "text-white" : "text-gray-600"
              }`}
            >
              All lists
            </Text>
          </TouchableOpacity>
          {members.map((m) => {
            const active = recipientFilter === m.id;
            const isYou = m.id === currentMember?.id;
            return (
              <TouchableOpacity
                key={m.id}
                onPress={() => setRecipientFilter(active ? null : m.id)}
                className={`px-3 py-1.5 rounded-full border mr-2 ${
                  active ? "bg-indigo-600 border-indigo-600" : "bg-white border-gray-200"
                }`}
              >
                <Text
                  className={`text-xs font-semibold ${
                    active ? "text-white" : "text-gray-600"
                  }`}
                >
                  {m.display_name}
                  {isYou ? " (You)" : ""}'s list
                </Text>
              </TouchableOpacity>
            );
          })}
          <TouchableOpacity
            onPress={() =>
              setRecipientFilter(recipientFilter === HOME_LIST_ID ? null : HOME_LIST_ID)
            }
            className={`px-3 py-1.5 rounded-full border mr-2 ${
              recipientFilter === HOME_LIST_ID
                ? "bg-emerald-600 border-emerald-600"
                : "bg-white border-gray-200"
            }`}
          >
            <Text
              className={`text-xs font-semibold ${
                recipientFilter === HOME_LIST_ID ? "text-white" : "text-gray-600"
              }`}
            >
              🏠 Home (shared)
            </Text>
          </TouchableOpacity>
        </ScrollView>
      </View>

      {/* Sort */}
      <View className="px-4 pb-2">
        <View className="flex-row flex-wrap gap-2">
          {([
            { v: "priority", l: "Priority (High → Low)" },
            { v: "price", l: "Price (High → Low)" },
            { v: "date_added", l: "Date Added (Oldest)" },
            { v: "date_added_newest", l: "Date Added (Newest)" },
            { v: "store", l: "Store (A → Z)" },
          ] as const).map((s) => {
            const active = sortMode === s.v;
            return (
              <TouchableOpacity
                key={s.v}
                onPress={() => setSortMode(s.v as SortMode)}
                className={`px-3 py-1.5 rounded-full border ${
                  active ? "bg-gray-900 border-gray-900" : "bg-white border-gray-200"
                }`}
              >
                <Text
                  className={`text-xs font-semibold ${
                    active ? "text-white" : "text-gray-600"
                  }`}
                >
                  {s.l}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
      </View>
      </>)}

      <ScrollView
        contentContainerClassName="px-4 py-4 pb-12"
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {visibleGifts.length === 0 ? (
          <View className="items-center py-16">
            <Text className="text-4xl mb-3">🎁</Text>
            <Text className="text-base font-semibold text-gray-700">No gifts yet</Text>
            <Text className="text-sm text-gray-400 mt-1 text-center">
              Tap + New to add an idea to a list.
            </Text>
          </View>
        ) : (
          sections.map((section) => (
          <View key={section.key}>
            <Text className="text-xs font-bold text-gray-700 uppercase tracking-wider mb-2 mt-1 px-1">
              {section.title} ({section.count})
            </Text>
          {section.units.map((unit) => {
            // Label shown above a card/set when viewing all lists together.
            const listLabel = (recipientId: string | null) => {
              if (recipientFilter !== null) return null;
              const recipient = members.find((m) => m.id === recipientId);
              return (
                <Text className="text-xs text-gray-700 mb-1 px-1">
                  {recipientId == null
                    ? "For 🏠 Home"
                    : recipient
                    ? `For ${recipient.display_name}${recipient.id === currentMember?.id ? " (You)" : ""}`
                    : ""}
                </Text>
              );
            };

            if (unit.type === "set") {
              return (
                <View key={unit.key} className="mb-3">
                  {listLabel(unit.recipientId)}
                  <View className="rounded-2xl border-2 border-indigo-300 bg-indigo-50 p-2">
                    <View className="px-1 pt-1 pb-2">
                      <Text className="text-sm font-bold text-indigo-900">
                        🎁 Set: {unit.setName}
                      </Text>
                      <Text className="text-xs text-indigo-700 mt-0.5">
                        These {unit.gifts.length} items are part of a set that's meant to be
                        purchased together — buy them all or none.
                      </Text>
                    </View>
                    {unit.gifts.map((g) => {
                      const flags = giftCardFlags(g);
                      return (
                        <GiftCard
                          key={g.id}
                          gift={g}
                          purchase={purchaseFor(g)}
                          orphan={false}
                          canSeeBought={flags.canSeeBought}
                          canMarkBought={flags.canMarkBought}
                          buyerName={flags.buyerName}
                          storeHint={null}
                          changeTag={changeTags.get(g.id)}
                          onMarkBought={(gift, bought) =>
                            setSetBoughtPrompt({
                              gift,
                              bought,
                              setName: unit.setName,
                              recipientId: unit.recipientId,
                              count: unit.gifts.length,
                              gifts: unit.gifts,
                            })
                          }
                          onToggleReceived={handleToggleReceived}
                          onEdit={openEdit}
                          onDelete={handleDelete}
                        />
                      );
                    })}
                  </View>
                </View>
              );
            }

            const g = unit.gift;
            const flags = giftCardFlags(g);
            return (
              <View key={g.id}>
                {listLabel(g.recipient_member_id ?? null)}
                <GiftCard
                  gift={g}
                  purchase={purchaseFor(g)}
                  orphan={isOrphan(g)}
                  canSeeBought={flags.canSeeBought}
                  canMarkBought={flags.canMarkBought}
                  buyerName={flags.buyerName}
                  storeHint={isOrphan(g) ? null : buildStoreHint(g)}
                  changeTag={changeTags.get(g.id)}
                  onMarkBought={handleMarkBought}
                  onToggleReceived={handleToggleReceived}
                  onEdit={openEdit}
                  onDelete={handleDelete}
                />
              </View>
            );
          })}
          </View>
          ))
        )}
      </ScrollView>

      {/* ── Gift Set "buy together" prompt ─────────────────────────────────── */}
      <Modal
        visible={!!setBoughtPrompt}
        animationType="fade"
        transparent
        onRequestClose={() => setSetBoughtPrompt(null)}
      >
        <View className="flex-1 bg-black/40 items-center justify-center px-8">
          <View className="bg-white rounded-2xl p-5 w-full max-w-[360px]">
            <Text className="text-base font-semibold text-gray-900 mb-1">
              Part of a set of {setBoughtPrompt?.count ?? 0}
            </Text>
            <Text className="text-sm text-gray-500 mb-5">
              "{setBoughtPrompt?.setName}" is a set that's meant to be purchased together. Do you
              want to {setBoughtPrompt?.bought ? "mark the whole set as bought" : "un-mark the whole set"}?
            </Text>
            <TouchableOpacity
              onPress={() => handleConfirmSetBought("all")}
              className="bg-indigo-600 rounded-xl py-3 items-center mb-2"
            >
              <Text className="text-white text-sm font-semibold">
                {setBoughtPrompt?.bought ? "Mark whole set" : "Un-mark whole set"}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => handleConfirmSetBought("one")}
              className="bg-white border border-gray-200 rounded-xl py-3 items-center mb-2"
            >
              <Text className="text-gray-700 text-sm font-semibold">Just this one</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setSetBoughtPrompt(null)} className="py-2 items-center">
              <Text className="text-gray-400 text-sm">Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── Holiday pop-up (marking a person-list gift bought) ────────────── */}
      <Modal
        visible={!!holidayPrompt}
        animationType="fade"
        transparent
        onRequestClose={() => setHolidayPrompt(null)}
      >
        <View className="flex-1 bg-black/40 items-center justify-center px-8">
          <View className="bg-white rounded-2xl p-5 w-full max-w-[360px]">
            <Text className="text-base font-semibold text-gray-900 mb-1">
              What's it for?
            </Text>
            <Text className="text-sm text-gray-500 mb-4">
              {holidayPrompt?.kind === "set"
                ? `Pick the holiday for the set of ${holidayPrompt.count}.`
                : "Pick the holiday this gift is for."}{" "}
              Only you can see that you bought it. It's cleared off the list after that holiday.
            </Text>
            {HOLIDAY_OPTIONS.map((o) => (
              <TouchableOpacity
                key={o.value}
                onPress={() => handlePickHoliday(o.value)}
                className="bg-white border border-gray-200 rounded-xl py-3 items-center mb-2"
              >
                <Text className="text-gray-800 text-sm font-semibold">
                  {o.emoji} {o.label}
                </Text>
              </TouchableOpacity>
            ))}
            <TouchableOpacity onPress={() => setHolidayPrompt(null)} className="py-2 items-center">
              <Text className="text-gray-400 text-sm">Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── Budget dialog (create / edit / delete; one budget per holiday) ──── */}
      <Modal
        visible={!!budgetModal}
        animationType="fade"
        transparent
        onRequestClose={() => setBudgetModal(null)}
      >
        <View className="flex-1 bg-black/40 items-center justify-center px-8">
          <View className="bg-white rounded-2xl p-5 w-full max-w-[360px]">
            <Text className="text-base font-semibold text-gray-900 mb-1">
              {budgetModal && budgetByHoliday.has(budgetModal.holiday) ? "Edit Budget" : "Create Budget"}
            </Text>
            <Text className="text-sm text-gray-500 mb-4">
              Pick the holiday, then enter how much you want to spend. Only you can see your budgets.
            </Text>
            <Text className="text-sm font-medium text-gray-700 mb-2">Holiday</Text>
            <View className="flex-row flex-wrap gap-2 mb-4">
              {HOLIDAY_OPTIONS.map((o) => {
                const active = budgetModal?.holiday === o.value;
                const existing = budgetByHoliday.get(o.value);
                return (
                  <TouchableOpacity
                    key={o.value}
                    onPress={() =>
                      setBudgetModal({
                        holiday: o.value,
                        amount: existing ? String(Number(existing.amount)) : "",
                      })
                    }
                    className={`px-3 py-1.5 rounded-full border ${
                      active ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                    }`}
                  >
                    <Text className={`text-sm font-medium ${active ? "text-white" : "text-gray-700"}`}>
                      {o.emoji} {o.label}
                      {existing ? " ✓" : ""}
                    </Text>
                  </TouchableOpacity>
                );
              })}
            </View>
            <Text className="text-sm font-medium text-gray-700 mb-1">Budget amount</Text>
            <TextInput
              className="bg-white border border-gray-200 rounded-xl px-3 py-2.5 text-sm text-gray-900 mb-4"
              value={budgetModal?.amount ?? ""}
              onChangeText={(t) => setBudgetModal((prev) => (prev ? { ...prev, amount: t } : prev))}
              placeholder="e.g. 500"
              placeholderTextColor="#9ca3af"
              keyboardType="decimal-pad"
            />
            <TouchableOpacity
              onPress={handleSaveBudget}
              disabled={upsertBudget.isPending}
              className="bg-blue-600 rounded-xl py-3 items-center mb-2"
            >
              <Text className="text-white text-sm font-semibold">
                {upsertBudget.isPending ? "Saving…" : "Save budget"}
              </Text>
            </TouchableOpacity>
            {budgetModal && budgetByHoliday.has(budgetModal.holiday) && (
              <TouchableOpacity
                onPress={handleDeleteBudget}
                className="bg-white border border-red-200 rounded-xl py-3 items-center mb-2"
              >
                <Text className="text-red-600 text-sm font-semibold">
                  Delete {HOLIDAY_LABEL[budgetModal.holiday]} budget
                </Text>
              </TouchableOpacity>
            )}
            <TouchableOpacity onPress={() => setBudgetModal(null)} className="py-2 items-center">
              <Text className="text-gray-400 text-sm">Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── Clear modal (pick one or more holidays) ─────────────────────────── */}
      <Modal
        visible={showClearModal}
        animationType="fade"
        transparent
        onRequestClose={() => setShowClearModal(false)}
      >
        <View className="flex-1 bg-black/40 items-center justify-center px-8">
          <View className="bg-white rounded-2xl p-5 w-full max-w-[360px]">
            <Text className="text-base font-semibold text-gray-900 mb-1">
              Which holidays do you want to clear?
            </Text>
            <Text className="text-sm text-gray-500 mb-4">
              Select one or more. Your bought and received gifts for those holidays
              leave your view and your total. Other people's lists don't change.
            </Text>
            {[
              ...HOLIDAY_OPTIONS.map((o) => ({ key: o.value as string, label: `${o.emoji} ${o.label}` })),
              { key: UNTAGGED_KEY, label: "No holiday / Home list" },
            ].map(({ key, label }) => {
              const active = clearSelection.includes(key);
              const amt = myTotalsByHoliday[key];
              return (
                <TouchableOpacity
                  key={key}
                  onPress={() => toggleClearSelection(key)}
                  className={`flex-row items-center justify-between rounded-xl px-4 py-3 mb-2 border ${
                    active ? "bg-blue-50 border-blue-500" : "bg-white border-gray-200"
                  }`}
                >
                  <Text className={`text-sm font-semibold ${active ? "text-blue-700" : "text-gray-800"}`}>
                    {active ? "☑" : "☐"}  {label}
                  </Text>
                  {amt != null && (
                    <Text className="text-xs text-gray-500">yours ${amt.toFixed(2)}</Text>
                  )}
                </TouchableOpacity>
              );
            })}
            <Text className="text-xs text-gray-400 mb-3">
              Home-list items only get zeroed from the totals — they stay on the list.
            </Text>
            <TouchableOpacity
              onPress={handleConfirmClear}
              disabled={clearSelection.length === 0 || clearHolidays.isPending}
              className={`rounded-xl py-3 items-center mb-2 ${
                clearSelection.length === 0 ? "bg-gray-300" : "bg-red-600"
              }`}
            >
              <Text className="text-white text-sm font-semibold">
                {clearHolidays.isPending ? "Clearing…" : "Clear selected"}
              </Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setShowClearModal(false)} className="py-2 items-center">
              <Text className="text-gray-400 text-sm">Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>

      {/* ── New Gift Modal ────────────────────────────────────────────────── */}
      <Modal
        visible={showNewModal}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setShowNewModal(false)}
      >
        <SafeAreaView className="flex-1 bg-[#BACAFF]">
          <View className="flex-row items-center px-4 py-3 border-b border-gray-100 bg-white">
            <TouchableOpacity
              onPress={() => {
                setShowNewModal(false);
                resetNewForm();
              }}
              className="mr-4"
            >
              <Text className="text-blue-600 text-base">Cancel</Text>
            </TouchableOpacity>
            <Text className="flex-1 text-lg font-semibold text-gray-900">New Gift</Text>
          </View>
          <ScrollView
            contentContainerClassName="px-4 py-4"
            keyboardShouldPersistTaps="handled"
          >
            <Text className="text-sm font-medium text-gray-700 mb-2">For</Text>
            <View className="flex-row flex-wrap gap-2 mb-4">
              {members.map((m) => {
                const active = (newRecipient ?? currentMember?.id) === m.id;
                return (
                  <TouchableOpacity
                    key={m.id}
                    onPress={() => setNewRecipient(m.id)}
                    className={`px-3 py-1.5 rounded-full border ${
                      active ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                    }`}
                  >
                    <Text
                      className={`text-sm font-medium ${
                        active ? "text-white" : "text-gray-700"
                      }`}
                    >
                      {m.display_name}
                      {m.id === currentMember?.id ? " (You)" : ""}
                    </Text>
                  </TouchableOpacity>
                );
              })}
              <TouchableOpacity
                onPress={() => setNewRecipient(HOME_LIST_ID)}
                className={`px-3 py-1.5 rounded-full border ${
                  newRecipient === HOME_LIST_ID
                    ? "bg-emerald-600 border-emerald-600"
                    : "bg-white border-gray-200"
                }`}
              >
                <Text
                  className={`text-sm font-medium ${
                    newRecipient === HOME_LIST_ID ? "text-white" : "text-gray-700"
                  }`}
                >
                  🏠 Home (shared)
                </Text>
              </TouchableOpacity>
            </View>

            <GiftFormFields
              name={newName} setName={setNewName}
              giftDate={newDate} setGiftDate={setNewDate}
              priority={newPriority} setPriority={setNewPriority}
              store={newStore} setStore={setNewStore}
              price={newPrice} setPrice={setNewPrice}
              color={newColor} setColor={setNewColor}
              size={newSize} setSize={setNewSize}
              link={newLink} setLink={setNewLink}
              setName_={newSetName} setSetName={setNewSetName}
              setSuggestions={newSetSuggestions}
            />

            <TouchableOpacity
              onPress={handleCreate}
              disabled={createGift.isPending}
              className="py-3 rounded-xl items-center bg-blue-600"
            >
              <Text className="text-sm font-semibold text-white">
                {createGift.isPending ? "Saving..." : "Add Gift"}
              </Text>
            </TouchableOpacity>
          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* ── Edit Gift Modal ───────────────────────────────────────────────── */}
      <Modal
        visible={!!editingGift}
        animationType="slide"
        presentationStyle="pageSheet"
        onRequestClose={() => setEditingGift(null)}
      >
        <SafeAreaView className="flex-1 bg-[#BACAFF]">
          <View className="flex-row items-center px-4 py-3 border-b border-gray-100 bg-white">
            <TouchableOpacity onPress={() => setEditingGift(null)} className="mr-4">
              <Text className="text-blue-600 text-base">Cancel</Text>
            </TouchableOpacity>
            <Text className="flex-1 text-lg font-semibold text-gray-900">Edit Gift</Text>
            <TouchableOpacity
              onPress={handleSaveEdit}
              disabled={updateGift.isPending}
            >
              <Text className="text-base font-semibold text-blue-600">
                {updateGift.isPending ? "Saving…" : "Save"}
              </Text>
            </TouchableOpacity>
          </View>
          <ScrollView
            contentContainerClassName="px-4 py-4"
            keyboardShouldPersistTaps="handled"
          >
            <Text className="text-sm font-medium text-gray-700 mb-2">On list</Text>
            <View className="flex-row flex-wrap gap-2 mb-1">
              {members.map((m) => {
                const active = editRecipient === m.id;
                return (
                  <TouchableOpacity
                    key={m.id}
                    onPress={() => handleEditListChange(m.id)}
                    className={`px-3 py-1.5 rounded-full border ${
                      active ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                    }`}
                  >
                    <Text
                      className={`text-sm font-medium ${
                        active ? "text-white" : "text-gray-700"
                      }`}
                    >
                      {m.display_name}
                      {m.id === currentMember?.id ? " (You)" : ""}
                    </Text>
                  </TouchableOpacity>
                );
              })}
              <TouchableOpacity
                onPress={() => handleEditListChange(HOME_LIST_ID)}
                className={`px-3 py-1.5 rounded-full border ${
                  editRecipient === HOME_LIST_ID
                    ? "bg-emerald-600 border-emerald-600"
                    : "bg-white border-gray-200"
                }`}
              >
                <Text
                  className={`text-sm font-medium ${
                    editRecipient === HOME_LIST_ID ? "text-white" : "text-gray-700"
                  }`}
                >
                  🏠 Home (shared)
                </Text>
              </TouchableOpacity>
            </View>
            <Text className="text-xs text-gray-400 mb-4">
              Move this gift to a different list if it was added to the wrong one.
            </Text>

            {/* Holiday — only for bought person-list gifts, and never shown to
                the recipient (it would give the surprise away). */}
            {editingGift &&
              purchaseFor(editingGift) &&
              editingGift.recipient_member_id !== currentMember?.id && (
                <>
                  <Text className="text-sm font-medium text-gray-700 mb-2">Bought for</Text>
                  <View className="flex-row flex-wrap gap-2 mb-1">
                    {HOLIDAY_OPTIONS.map((o) => {
                      const active = editHoliday === o.value;
                      return (
                        <TouchableOpacity
                          key={o.value}
                          onPress={() => handleEditHoliday(active ? null : o.value)}
                          className={`px-3 py-1.5 rounded-full border ${
                            active ? "bg-blue-600 border-blue-600" : "bg-white border-gray-200"
                          }`}
                        >
                          <Text className={`text-sm font-medium ${active ? "text-white" : "text-gray-700"}`}>
                            {o.emoji} {o.label}
                          </Text>
                        </TouchableOpacity>
                      );
                    })}
                  </View>
                  <Text className="text-xs text-gray-400 mb-4">
                    Bought gifts are deleted after their holiday. Leave blank to keep it.
                  </Text>
                </>
              )}

            <GiftFormFields
              name={editName} setName={setEditName}
              giftDate={editDate} setGiftDate={setEditDate}
              priority={editPriority} setPriority={setEditPriority}
              store={editStore} setStore={setEditStore}
              price={editPrice} setPrice={setEditPrice}
              color={editColor} setColor={setEditColor}
              size={editSize} setSize={setEditSize}
              link={editLink} setLink={setEditLink}
              setName_={editSetName} setSetName={setEditSetName}
              setSuggestions={editSetSuggestions}
            />

          </ScrollView>
        </SafeAreaView>
      </Modal>

      {/* ── Move-list prompt (gift is part of a set) ───────────────────────── */}
      <Modal
        visible={!!moveListPrompt}
        animationType="fade"
        transparent
        onRequestClose={() => setMoveListPrompt(null)}
      >
        <View className="flex-1 bg-black/40 items-center justify-center px-8">
          <View className="bg-white rounded-2xl p-5 w-full max-w-[360px]">
            <Text className="text-base font-semibold text-gray-900 mb-1">
              Part of a set of {moveListPrompt?.count ?? 0}
            </Text>
            <Text className="text-sm text-gray-500 mb-5">
              "{moveListPrompt?.setName}" is a set. Do you want to move just this item to{" "}
              {moveListPrompt?.targetLabel}, or the whole set?
            </Text>
            <TouchableOpacity
              onPress={() => {
                const p = moveListPrompt;
                setMoveListPrompt(null);
                if (p) doMoveEditList(p.targetChip, "all");
              }}
              className="bg-indigo-600 rounded-xl py-3 items-center mb-2"
            >
              <Text className="text-white text-sm font-semibold">Move whole set</Text>
            </TouchableOpacity>
            <TouchableOpacity
              onPress={() => {
                const p = moveListPrompt;
                setMoveListPrompt(null);
                if (p) doMoveEditList(p.targetChip, "one");
              }}
              className="bg-white border border-gray-200 rounded-xl py-3 items-center mb-2"
            >
              <Text className="text-gray-700 text-sm font-semibold">Just this item</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setMoveListPrompt(null)} className="py-2 items-center">
              <Text className="text-gray-400 text-sm">Cancel</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}
