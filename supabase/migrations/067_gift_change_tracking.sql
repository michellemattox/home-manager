-- ============================================================================
-- 067: Gift change tracking ("what's new since you were last here")
-- ============================================================================
-- Powers the Home pop-up ("Sean has added: … / Sean has modified: …") and the
-- session-only "New" / "Recently Modified" badges on the Gifts tab.
--
-- • gifts.updated_at / updated_by_member_id — stamped by a BEFORE UPDATE
--   trigger when a signed-in member edits a user-visible field. Bought /
--   holiday / totals fields are deliberately ignored so the pop-up can never
--   hint that something was purchased. System jobs (auth.uid() NULL) never
--   stamp.
-- • member_gift_seen — one private "last seen" timestamp per member. Not
--   exposed to the Data API: it's only touched through mark_gifts_seen().
-- • mark_gifts_seen(p_member_id) — atomically returns the PREVIOUS last-seen
--   time (NULL on a member's first visit) and records now(). The app calls it
--   at the start of each visit and when it goes to the background.
-- ============================================================================

-- ── gifts: who last changed it, and when ────────────────────────────────────
ALTER TABLE public.gifts
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS updated_by_member_id UUID
    REFERENCES household_members(id) ON DELETE SET NULL;

CREATE OR REPLACE FUNCTION public.gifts_stamp_modified()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor UUID;
BEGIN
  -- System job (e.g. holiday auto-clear) — not a member's edit.
  IF auth.uid() IS NULL THEN
    RETURN NEW;
  END IF;

  -- Only user-visible list fields count as a "modification".
  IF NEW.name                IS NOT DISTINCT FROM OLD.name
     AND NEW.price           IS NOT DISTINCT FROM OLD.price
     AND NEW.store           IS NOT DISTINCT FROM OLD.store
     AND NEW.priority        IS NOT DISTINCT FROM OLD.priority
     AND NEW.color_material  IS NOT DISTINCT FROM OLD.color_material
     AND NEW.size            IS NOT DISTINCT FROM OLD.size
     AND NEW.link            IS NOT DISTINCT FROM OLD.link
     AND NEW.gift_date       IS NOT DISTINCT FROM OLD.gift_date
     AND NEW.set_name        IS NOT DISTINCT FROM OLD.set_name
     AND NEW.recipient_member_id IS NOT DISTINCT FROM OLD.recipient_member_id
  THEN
    -- Nothing visible changed; never let a client forge the stamp either.
    NEW.updated_at := OLD.updated_at;
    NEW.updated_by_member_id := OLD.updated_by_member_id;
    RETURN NEW;
  END IF;

  SELECT id INTO actor
  FROM household_members
  WHERE user_id = auth.uid()::TEXT
    AND household_id = NEW.household_id
    AND invite_token IS NULL
  LIMIT 1;

  NEW.updated_at := now();
  NEW.updated_by_member_id := actor;
  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gifts_stamp_modified() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS gifts_stamp_modified ON gifts;
CREATE TRIGGER gifts_stamp_modified
  BEFORE UPDATE ON gifts
  FOR EACH ROW EXECUTE FUNCTION public.gifts_stamp_modified();

-- ── Per-member "last seen" marker ───────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.member_gift_seen (
  member_id UUID PRIMARY KEY REFERENCES household_members(id) ON DELETE CASCADE,
  seen_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- RLS on, no policies, no Data API grants: reachable only via the function below.
ALTER TABLE public.member_gift_seen ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.mark_gifts_seen(p_member_id UUID)
RETURNS TIMESTAMPTZ
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  prev TIMESTAMPTZ;
BEGIN
  IF p_member_id IS NULL
     OR p_member_id NOT IN (SELECT public.current_member_ids()) THEN
    RAISE EXCEPTION 'not your member id';
  END IF;

  SELECT seen_at INTO prev
  FROM member_gift_seen
  WHERE member_id = p_member_id
  FOR UPDATE;

  INSERT INTO member_gift_seen (member_id, seen_at)
  VALUES (p_member_id, now())
  ON CONFLICT (member_id) DO UPDATE SET seen_at = EXCLUDED.seen_at;

  RETURN prev;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.mark_gifts_seen(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_gifts_seen(UUID) TO authenticated;
