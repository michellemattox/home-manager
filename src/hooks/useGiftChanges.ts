import { useEffect, useMemo, useRef } from "react";
import { AppState } from "react-native";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/lib/supabase";
import { useGiftSessionStore } from "@/stores/giftSessionStore";
import type { Gift } from "@/types/app.types";

/**
 * Returning to the app after at least this long in the background counts as a
 * new visit: the previous visit's "New" / "Recently Modified" flags fall away
 * and anything changed since then is reported fresh. Shorter trips away (e.g.
 * opening a gift's store link and coming back) keep the current visit.
 */
const NEW_VISIT_AFTER_MS = 10 * 60 * 1000;

async function markSeen(memberId: string): Promise<string | null> {
  const { data, error } = await supabase.rpc("mark_gifts_seen", { p_member_id: memberId });
  if (error) throw error;
  return (data as string | null) ?? null;
}

/**
 * Mounted once in the app layout. Starts a gift "visit" for the signed-in
 * member: records the previous last-seen time in the session store and stamps
 * now() as the new one (migration 067). Also stamps on going to the
 * background so the next visit only reports what happened after this one.
 */
export function useGiftSeenSession(memberId: string | undefined) {
  const startSession = useGiftSessionStore((s) => s.startSession);
  const reset = useGiftSessionStore((s) => s.reset);
  const backgroundedAt = useRef<number | null>(null);
  const qc = useQueryClient();

  useEffect(() => {
    if (!memberId) {
      reset();
      return;
    }
    let cancelled = false;
    const begin = () => {
      markSeen(memberId)
        .then((prev) => {
          if (cancelled) return;
          startSession(memberId, prev);
          // Make sure Home judges the pop-up on data fetched for this visit.
          qc.invalidateQueries({ queryKey: ["gifts"] });
        })
        .catch(() => {
          // Migration not applied yet / offline: just skip the feature.
        });
    };
    begin();

    const sub = AppState.addEventListener("change", (next) => {
      if (next === "active") {
        const away = backgroundedAt.current;
        backgroundedAt.current = null;
        if (away != null && Date.now() - away >= NEW_VISIT_AFTER_MS) begin();
      } else if (backgroundedAt.current == null) {
        backgroundedAt.current = Date.now();
        markSeen(memberId).catch(() => {});
      }
    });
    return () => {
      cancelled = true;
      sub.remove();
    };
  }, [memberId, startSession, reset, qc]);
}

export type GiftChangeTag = "new" | "modified";

export interface GiftChanges {
  /** Gifts added by someone else since the last visit. */
  added: Gift[];
  /** Pre-existing gifts someone else edited since the last visit. */
  modified: Gift[];
  /** gift id → tag, for the Gifts-tab badges. */
  tags: Map<string, GiftChangeTag>;
}

const EMPTY: GiftChanges = { added: [], modified: [], tags: new Map() };

/** What other members added/changed in `gifts` since this visit's `since`. */
export function useGiftChanges(gifts: Gift[], memberId: string | undefined): GiftChanges {
  const since = useGiftSessionStore((s) => s.since);
  const sessionMember = useGiftSessionStore((s) => s.memberId);

  return useMemo(() => {
    if (!since || !memberId || sessionMember !== memberId) return EMPTY;
    const sinceMs = new Date(since).getTime();
    const after = (ts: string | null) => ts != null && new Date(ts).getTime() > sinceMs;

    const added: Gift[] = [];
    const modified: Gift[] = [];
    const tags = new Map<string, GiftChangeTag>();
    for (const g of gifts) {
      if (after(g.created_at)) {
        if (g.added_by_member_id && g.added_by_member_id !== memberId) {
          added.push(g);
          tags.set(g.id, "new");
          continue;
        }
      }
      if (
        after(g.updated_at) &&
        g.updated_by_member_id &&
        g.updated_by_member_id !== memberId
      ) {
        modified.push(g);
        tags.set(g.id, "modified");
      }
    }
    return { added, modified, tags };
  }, [gifts, memberId, since, sessionMember]);
}
