import { create } from "zustand";

/**
 * Session-only (NOT persisted) state for "what changed in Gifts since your
 * last visit". `since` is the member's previous last-seen time, fetched once
 * per visit by `useGiftSeenSession`. A new visit (app launch, or returning
 * after a long time in the background) replaces it, so the Home pop-up and
 * the Gifts-tab "New" / "Recently Modified" badges only last for one visit.
 */
interface GiftSessionState {
  /** Member the session belongs to (guards against account switches). */
  memberId: string | null;
  /** Previous last-seen time. null = not loaded yet, or first-ever visit. */
  since: string | null;
  /** Date.now() when this visit started; data fetched before it is stale. */
  startedAt: number;
  /** The Home pop-up was closed (or had nothing to show) this visit. */
  popupDismissed: boolean;
  startSession: (memberId: string, since: string | null) => void;
  dismissPopup: () => void;
  reset: () => void;
}

export const useGiftSessionStore = create<GiftSessionState>()((set) => ({
  memberId: null,
  since: null,
  startedAt: 0,
  popupDismissed: false,
  startSession: (memberId, since) => set({ memberId, since, startedAt: Date.now(), popupDismissed: false }),
  dismissPopup: () => set({ popupDismissed: true }),
  reset: () => set({ memberId: null, since: null, startedAt: 0, popupDismissed: false }),
}));
