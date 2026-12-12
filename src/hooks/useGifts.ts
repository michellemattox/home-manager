import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import type { Gift, GiftHoliday, GiftPurchase, GiftAlert, GiftBudget } from "@/types/app.types";

export function useGifts(householdId: string | undefined) {
  return useQuery({
    queryKey: ["gifts", householdId],
    queryFn: async () => {
      if (!householdId) return [];
      const { data, error } = await supabase
        .from("gifts")
        .select("*")
        .eq("household_id", householdId)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Gift[];
    },
    enabled: !!householdId,
  });
}

export function useCreateGift() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (gift: Omit<Gift, "id" | "created_at" | "bought" | "bought_by_member_id" | "bought_at" | "totals_cleared_at" | "holiday" | "updated_at" | "updated_by_member_id">) => {
      const { data, error } = await supabase
        .from("gifts")
        .insert(gift)
        .select()
        .single();
      if (error) throw error;
      return data as Gift;
    },
    onSuccess: (data) =>
      qc.invalidateQueries({ queryKey: ["gifts", data.household_id] }),
  });
}

export function useUpdateGift() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      householdId,
      updates,
    }: {
      id: string;
      householdId: string;
      updates: Partial<Gift>;
    }) => {
      const { error } = await supabase.from("gifts").update(updates).eq("id", id);
      if (error) throw error;
      return householdId;
    },
    onSuccess: (householdId) => {
      qc.invalidateQueries({ queryKey: ["gifts", householdId] });
      qc.invalidateQueries({ queryKey: ["gift_purchases", householdId] });
    },
  });
}

// SHARED Home-list bought toggle (visible to everyone). Person-list gifts use
// the private gift_purchases hooks below instead — the DB strips these fields
// from person-list rows (migration 066).
export function useMarkGiftBought() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      householdId,
      buyerId,
      bought,
      holiday,
    }: {
      id: string;
      householdId: string;
      buyerId: string;
      bought: boolean;
      /** Occasion the gift was bought for (person lists only; Home list passes none). */
      holiday?: GiftHoliday | null;
    }) => {
      const updates = bought
        ? { bought: true, bought_by_member_id: buyerId, bought_at: new Date().toISOString(), holiday: holiday ?? null }
        : { bought: false, bought_by_member_id: null, bought_at: null, holiday: null };
      const { error } = await supabase.from("gifts").update(updates).eq("id", id);
      if (error) throw error;
      return householdId;
    },
    onSuccess: (householdId) =>
      qc.invalidateQueries({ queryKey: ["gifts", householdId] }),
  });
}

// SHARED Home-list only (see useMarkGiftBought). Mark every item in a gift set
// bought/unbought at once. A set is the rows that
// share the same set_name within one list (same recipient, or the shared Home list
// where recipient_member_id is null).
export function useMarkGiftSetBought() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      householdId,
      recipientMemberId,
      setName,
      buyerId,
      bought,
      holiday,
    }: {
      householdId: string;
      recipientMemberId: string | null;
      setName: string;
      buyerId: string;
      bought: boolean;
      /** Occasion the gift was bought for (person lists only; Home list passes none). */
      holiday?: GiftHoliday | null;
    }) => {
      const updates = bought
        ? { bought: true, bought_by_member_id: buyerId, bought_at: new Date().toISOString(), holiday: holiday ?? null }
        : { bought: false, bought_by_member_id: null, bought_at: null, holiday: null };
      const base = supabase
        .from("gifts")
        .update(updates)
        .eq("household_id", householdId)
        .eq("set_name", setName);
      const { error } = await (recipientMemberId == null
        ? base.is("recipient_member_id", null)
        : base.eq("recipient_member_id", recipientMemberId));
      if (error) throw error;
      return householdId;
    },
    onSuccess: (householdId) =>
      qc.invalidateQueries({ queryKey: ["gifts", householdId] }),
  });
}

// Move every item in a gift set from one list to another at once. Mirrors
// useMarkGiftSetBought's filtering: a set is the rows sharing set_name within one
// list (a recipient, or the shared Home list where recipient_member_id is null).
export function useMoveGiftSetToList() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      householdId,
      fromRecipientId,
      setName,
      toRecipientId,
    }: {
      householdId: string;
      fromRecipientId: string | null;
      setName: string;
      toRecipientId: string | null;
    }) => {
      const base = supabase
        .from("gifts")
        .update({ recipient_member_id: toRecipientId })
        .eq("household_id", householdId)
        .eq("set_name", setName);
      const { error } = await (fromRecipientId == null
        ? base.is("recipient_member_id", null)
        : base.eq("recipient_member_id", fromRecipientId));
      if (error) throw error;
      return householdId;
    },
    onSuccess: (householdId) =>
      qc.invalidateQueries({ queryKey: ["gifts", householdId] }),
  });
}

// Deleting a gift. If *you* bought it, your own purchase goes too (you chose to
// remove it). Anyone else who bought it keeps theirs via the snapshot and gets
// a "deleted" alert (trigger in migration 066).
export function useDeleteGift() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      householdId,
      myPurchaseId,
    }: {
      id: string;
      householdId: string;
      myPurchaseId?: string | null;
    }) => {
      if (myPurchaseId) {
        const { error: pErr } = await supabase.from("gift_purchases").delete().eq("id", myPurchaseId);
        if (pErr) throw pErr;
      }
      const { error } = await supabase.from("gifts").delete().eq("id", id);
      if (error) throw error;
      return householdId;
    },
    onSuccess: (householdId) => {
      qc.invalidateQueries({ queryKey: ["gifts", householdId] });
      qc.invalidateQueries({ queryKey: ["gift_purchases", householdId] });
    },
  });
}

// Clear the chosen holidays from YOUR view only: your purchases tagged with
// them get cleared_at, which drops them out of your Bought/Received sections
// and your total. The gifts stay on everyone else's lists; the nightly
// auto-clear deletes them after the holiday (migration 066).
// `includeUntagged` clears your untagged purchases the same way, and keeps the
// original shared Home-list behavior: zero bought Home items via
// totals_cleared_at, rows stay.
export function useClearGiftHolidays() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      householdId,
      buyerId,
      holidays,
      includeUntagged,
    }: {
      householdId: string;
      buyerId: string;
      holidays: GiftHoliday[];
      includeUntagged: boolean;
    }) => {
      const now = new Date().toISOString();
      if (holidays.length > 0) {
        const { error } = await supabase
          .from("gift_purchases")
          .update({ cleared_at: now })
          .eq("household_id", householdId)
          .eq("buyer_member_id", buyerId)
          .is("cleared_at", null)
          .in("holiday", holidays);
        if (error) throw error;
      }
      if (includeUntagged) {
        const { error: pErr } = await supabase
          .from("gift_purchases")
          .update({ cleared_at: now })
          .eq("household_id", householdId)
          .eq("buyer_member_id", buyerId)
          .is("cleared_at", null)
          .is("holiday", null);
        if (pErr) throw pErr;
        const { error } = await supabase
          .from("gifts")
          .update({ totals_cleared_at: now })
          .eq("household_id", householdId)
          .is("recipient_member_id", null)
          .eq("bought", true)
          .is("totals_cleared_at", null);
        if (error) throw error;
      }
      return householdId;
    },
    onSuccess: (householdId) => {
      qc.invalidateQueries({ queryKey: ["gifts", householdId] });
      qc.invalidateQueries({ queryKey: ["gift_purchases", householdId] });
    },
  });
}

// ─── Private purchases (person lists) ──────────────────────────────────────────
// RLS returns only the signed-in member's own rows (migration 066).

export function useMyGiftPurchases(householdId: string | undefined) {
  return useQuery({
    queryKey: ["gift_purchases", householdId],
    queryFn: async () => {
      if (!householdId) return [];
      const { data, error } = await supabase
        .from("gift_purchases")
        .select("*")
        .eq("household_id", householdId);
      if (error) throw error;
      return (data ?? []) as GiftPurchase[];
    },
    enabled: !!householdId,
  });
}

/** Mark one or more person-list gifts bought — privately, for `buyerId` only. */
export function useBuyGifts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      householdId,
      buyerId,
      gifts,
      holiday,
    }: {
      householdId: string;
      buyerId: string;
      gifts: Gift[];
      holiday: GiftHoliday | null;
    }) => {
      const now = new Date().toISOString();
      const rows = gifts.map((g) => ({
        household_id: householdId,
        gift_id: g.id,
        buyer_member_id: buyerId,
        holiday,
        bought_at: now,
        received_at: null,
        cleared_at: null,
        gift_name: g.name,
        gift_price: g.price,
        recipient_member_id: g.recipient_member_id,
        set_name: g.set_name,
      }));
      const { error } = await supabase
        .from("gift_purchases")
        .upsert(rows, { onConflict: "gift_id,buyer_member_id" });
      if (error) throw error;
      return householdId;
    },
    onSuccess: (householdId) =>
      qc.invalidateQueries({ queryKey: ["gift_purchases", householdId] }),
  });
}

/** Undo "Bought": deletes your purchase rows, returning the gifts to Not Yet Bought. */
export function useUnbuyGifts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ householdId, purchaseIds }: { householdId: string; purchaseIds: string[] }) => {
      if (purchaseIds.length === 0) return householdId;
      const { error } = await supabase.from("gift_purchases").delete().in("id", purchaseIds);
      if (error) throw error;
      return householdId;
    },
    onSuccess: (householdId) =>
      qc.invalidateQueries({ queryKey: ["gift_purchases", householdId] }),
  });
}

/** Update fields on your own purchase (received_at, holiday). */
export function useUpdateGiftPurchase() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      householdId,
      purchaseId,
      updates,
    }: {
      householdId: string;
      purchaseId: string;
      updates: Partial<Pick<GiftPurchase, "received_at" | "holiday">>;
    }) => {
      const { error } = await supabase.from("gift_purchases").update(updates).eq("id", purchaseId);
      if (error) throw error;
      return householdId;
    },
    onSuccess: (householdId) =>
      qc.invalidateQueries({ queryKey: ["gift_purchases", householdId] }),
  });
}

// ─── Alerts (someone edited / deleted a gift you bought) ───────────────────────

export function useGiftAlerts(householdId: string | undefined) {
  return useQuery({
    queryKey: ["gift_alerts", householdId],
    queryFn: async () => {
      if (!householdId) return [];
      const { data, error } = await supabase
        .from("gift_alerts")
        .select("*")
        .eq("household_id", householdId)
        .is("dismissed_at", null)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as GiftAlert[];
    },
    enabled: !!householdId,
  });
}

export function useDismissGiftAlerts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ householdId, alertIds }: { householdId: string; alertIds: string[] }) => {
      if (alertIds.length === 0) return householdId;
      const { error } = await supabase
        .from("gift_alerts")
        .update({ dismissed_at: new Date().toISOString() })
        .in("id", alertIds);
      if (error) throw error;
      return householdId;
    },
    onSuccess: (householdId) =>
      qc.invalidateQueries({ queryKey: ["gift_alerts", householdId] }),
  });
}

// ─── Budgets (private, one per holiday per member) ─────────────────────────────

export function useGiftBudgets(householdId: string | undefined) {
  return useQuery({
    queryKey: ["gift_budgets", householdId],
    queryFn: async () => {
      if (!householdId) return [];
      const { data, error } = await supabase
        .from("gift_budgets")
        .select("*")
        .eq("household_id", householdId);
      if (error) throw error;
      return (data ?? []) as GiftBudget[];
    },
    enabled: !!householdId,
  });
}

export function useUpsertGiftBudget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      householdId,
      memberId,
      holiday,
      amount,
    }: {
      householdId: string;
      memberId: string;
      holiday: GiftHoliday;
      amount: number;
    }) => {
      const { error } = await supabase.from("gift_budgets").upsert(
        {
          household_id: householdId,
          member_id: memberId,
          holiday,
          amount,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "member_id,holiday" }
      );
      if (error) throw error;
      return householdId;
    },
    onSuccess: (householdId) =>
      qc.invalidateQueries({ queryKey: ["gift_budgets", householdId] }),
  });
}

export function useDeleteGiftBudget() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ householdId, budgetId }: { householdId: string; budgetId: string }) => {
      const { error } = await supabase.from("gift_budgets").delete().eq("id", budgetId);
      if (error) throw error;
      return householdId;
    },
    onSuccess: (householdId) =>
      qc.invalidateQueries({ queryKey: ["gift_budgets", householdId] }),
  });
}
