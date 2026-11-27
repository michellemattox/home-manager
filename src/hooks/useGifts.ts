import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import type { Gift, GiftHoliday } from "@/types/app.types";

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
    mutationFn: async (gift: Omit<Gift, "id" | "created_at" | "bought" | "bought_by_member_id" | "bought_at" | "totals_cleared_at" | "holiday">) => {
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
    onSuccess: (householdId) =>
      qc.invalidateQueries({ queryKey: ["gifts", householdId] }),
  });
}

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

// Mark every item in a gift set bought/unbought at once. A set is the rows that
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

export function useDeleteGift() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, householdId }: { id: string; householdId: string }) => {
      const { error } = await supabase.from("gifts").delete().eq("id", id);
      if (error) throw error;
      return householdId;
    },
    onSuccess: (householdId) =>
      qc.invalidateQueries({ queryKey: ["gifts", householdId] }),
  });
}

// Clear the chosen holidays: bought gifts tagged with any of them on a person's
// list are DELETED (removing them from the recipient's list and from the
// buyer's running total, which is summed from bought rows). `includeUntagged`
// covers everything else that still counts toward a total — bought Home-list
// items and person-list items with no holiday — using the original Clear
// Totals behavior: zero them via totals_cleared_at but keep the rows.
// The same holiday deletes also run automatically from pg_cron (migration 064).
export function useClearGiftHolidays() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      householdId,
      holidays,
      includeUntagged,
    }: {
      householdId: string;
      holidays: GiftHoliday[];
      includeUntagged: boolean;
    }) => {
      if (holidays.length > 0) {
        const { error } = await supabase
          .from("gifts")
          .delete()
          .eq("household_id", householdId)
          .eq("bought", true)
          .not("recipient_member_id", "is", null)
          .in("holiday", holidays);
        if (error) throw error;
      }
      if (includeUntagged) {
        const { error } = await supabase
          .from("gifts")
          .update({ totals_cleared_at: new Date().toISOString() })
          .eq("household_id", householdId)
          .eq("bought", true)
          .is("holiday", null)
          .is("totals_cleared_at", null);
        if (error) throw error;
      }
      return householdId;
    },
    onSuccess: (householdId) =>
      qc.invalidateQueries({ queryKey: ["gifts", householdId] }),
  });
}
