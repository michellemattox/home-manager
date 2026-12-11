-- ============================================================================
-- 066: Private gift purchases, change alerts, and per-user gift budgets
-- ============================================================================
-- Bought status for PERSON-LIST gifts moves out of the shared `gifts` row into
-- `gift_purchases`, one row per (gift, buyer). RLS lets each member read only
-- their own purchases, so nobody else can tell an item was bought — not in the
-- UI, not over the API, not over realtime.
--
-- The shared HOME list is unchanged: it keeps using gifts.bought /
-- bought_by_member_id / bought_at / totals_cleared_at, visible to everyone.
--
-- • gift_purchases — bought_at, holiday, received_at, cleared_at (Clear removes
--   it from *your* sections and total only), plus a snapshot of the gift's
--   name / price / list / set so it survives the gift being deleted.
-- • gift_alerts — written by a trigger when someone ELSE edits or deletes a
--   gift you bought. Only the buyer can read their alerts.
-- • gift_budgets — one budget per member per holiday. Private to that member.
-- • auto_clear_holiday_gifts() — now reads holidays from gift_purchases and
--   deletes both the gift (off everyone's list) and the purchase after the
--   holiday.
--
-- Existing data: every bought person-list gift is copied into gift_purchases
-- for its buyer, then the shared bought fields on those gifts are wiped.
-- ============================================================================

-- ── Helper: the signed-in user's member ids ─────────────────────────────────
CREATE OR REPLACE FUNCTION public.current_member_ids()
RETURNS SETOF UUID
LANGUAGE sql
SECURITY DEFINER
STABLE
SET search_path = public
AS $$
  SELECT id FROM household_members
  WHERE user_id = auth.uid()::TEXT
    AND invite_token IS NULL;
$$;

REVOKE EXECUTE ON FUNCTION public.current_member_ids() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.current_member_ids() TO authenticated;

-- ── gift_purchases ──────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.gift_purchases (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  -- SET NULL: if someone deletes the gift, the buyer keeps the purchase (and
  -- its amount in their total) using the snapshot columns below.
  gift_id UUID REFERENCES gifts(id) ON DELETE SET NULL,
  buyer_member_id UUID NOT NULL REFERENCES household_members(id) ON DELETE CASCADE,
  holiday TEXT CHECK (holiday IN ('birthday', 'christmas', 'anniversary', 'other')),
  bought_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  received_at TIMESTAMPTZ,
  cleared_at TIMESTAMPTZ,
  -- Snapshot of the gift, kept in sync by trigger while the gift exists.
  gift_name TEXT,
  gift_price NUMERIC(10, 2),
  recipient_member_id UUID REFERENCES household_members(id) ON DELETE SET NULL,
  set_name TEXT,
  created_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (gift_id, buyer_member_id)
);

grant select, insert, update, delete on public.gift_purchases to anon, authenticated;

CREATE INDEX IF NOT EXISTS gift_purchases_buyer_idx
  ON gift_purchases (household_id, buyer_member_id);
CREATE INDEX IF NOT EXISTS gift_purchases_gift_idx
  ON gift_purchases (gift_id);

ALTER TABLE gift_purchases ENABLE ROW LEVEL SECURITY;

-- Deviates from the usual is_household_member() pattern on purpose: rows are
-- visible ONLY to the buyer, not the whole household.
DROP POLICY IF EXISTS "gift_purchases_select_own" ON gift_purchases;
CREATE POLICY "gift_purchases_select_own" ON gift_purchases FOR SELECT TO authenticated
  USING (buyer_member_id IN (SELECT public.current_member_ids()));

DROP POLICY IF EXISTS "gift_purchases_insert_own" ON gift_purchases;
CREATE POLICY "gift_purchases_insert_own" ON gift_purchases FOR INSERT TO authenticated
  WITH CHECK (
    buyer_member_id IN (SELECT public.current_member_ids())
    AND is_household_member(household_id)
    AND (
      gift_id IS NULL
      OR EXISTS (
        SELECT 1 FROM gifts g
        WHERE g.id = gift_id AND g.household_id = gift_purchases.household_id
      )
    )
  );

DROP POLICY IF EXISTS "gift_purchases_update_own" ON gift_purchases;
CREATE POLICY "gift_purchases_update_own" ON gift_purchases FOR UPDATE TO authenticated
  USING (buyer_member_id IN (SELECT public.current_member_ids()))
  WITH CHECK (buyer_member_id IN (SELECT public.current_member_ids()));

DROP POLICY IF EXISTS "gift_purchases_delete_own" ON gift_purchases;
CREATE POLICY "gift_purchases_delete_own" ON gift_purchases FOR DELETE TO authenticated
  USING (buyer_member_id IN (SELECT public.current_member_ids()));

-- ── gift_alerts ─────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.gift_alerts (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  member_id UUID NOT NULL REFERENCES household_members(id) ON DELETE CASCADE, -- the buyer who sees it
  gift_id UUID,          -- no FK: the gift may already be deleted
  gift_name TEXT,
  kind TEXT NOT NULL CHECK (kind IN ('modified', 'deleted')),
  changes TEXT[] NOT NULL DEFAULT '{}',
  created_at TIMESTAMPTZ DEFAULT NOW(),
  dismissed_at TIMESTAMPTZ
);

grant select, insert, update, delete on public.gift_alerts to anon, authenticated;

CREATE INDEX IF NOT EXISTS gift_alerts_member_idx
  ON gift_alerts (member_id) WHERE dismissed_at IS NULL;

ALTER TABLE gift_alerts ENABLE ROW LEVEL SECURITY;

-- Only the buyer can read / dismiss / delete their alerts. There is no INSERT
-- policy: alerts are written only by the SECURITY DEFINER trigger below.
DROP POLICY IF EXISTS "gift_alerts_select_own" ON gift_alerts;
CREATE POLICY "gift_alerts_select_own" ON gift_alerts FOR SELECT TO authenticated
  USING (member_id IN (SELECT public.current_member_ids()));

DROP POLICY IF EXISTS "gift_alerts_update_own" ON gift_alerts;
CREATE POLICY "gift_alerts_update_own" ON gift_alerts FOR UPDATE TO authenticated
  USING (member_id IN (SELECT public.current_member_ids()))
  WITH CHECK (member_id IN (SELECT public.current_member_ids()));

DROP POLICY IF EXISTS "gift_alerts_delete_own" ON gift_alerts;
CREATE POLICY "gift_alerts_delete_own" ON gift_alerts FOR DELETE TO authenticated
  USING (member_id IN (SELECT public.current_member_ids()));

-- ── gift_budgets ────────────────────────────────────────────────────────────
CREATE TABLE IF NOT EXISTS public.gift_budgets (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  household_id UUID NOT NULL REFERENCES households(id) ON DELETE CASCADE,
  member_id UUID NOT NULL REFERENCES household_members(id) ON DELETE CASCADE,
  holiday TEXT NOT NULL CHECK (holiday IN ('birthday', 'christmas', 'anniversary', 'other')),
  amount NUMERIC(10, 2) NOT NULL CHECK (amount > 0),
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  UNIQUE (member_id, holiday)
);

grant select, insert, update, delete on public.gift_budgets to anon, authenticated;

ALTER TABLE gift_budgets ENABLE ROW LEVEL SECURITY;

-- Budgets are private to the member who made them.
DROP POLICY IF EXISTS "gift_budgets_own" ON gift_budgets;
CREATE POLICY "gift_budgets_own" ON gift_budgets TO authenticated
  USING (member_id IN (SELECT public.current_member_ids()))
  WITH CHECK (
    member_id IN (SELECT public.current_member_ids())
    AND is_household_member(household_id)
  );

-- ── Move existing bought person-list gifts into gift_purchases ───────────────
INSERT INTO gift_purchases (
  household_id, gift_id, buyer_member_id, holiday, bought_at, cleared_at,
  gift_name, gift_price, recipient_member_id, set_name
)
SELECT household_id, id, bought_by_member_id, holiday, COALESCE(bought_at, NOW()),
       totals_cleared_at, name, price, recipient_member_id, set_name
FROM gifts
WHERE bought
  AND recipient_member_id IS NOT NULL
  AND bought_by_member_id IS NOT NULL
ON CONFLICT (gift_id, buyer_member_id) DO NOTHING;

UPDATE gifts
SET bought = FALSE, bought_by_member_id = NULL, bought_at = NULL,
    holiday = NULL, totals_cleared_at = NULL
WHERE recipient_member_id IS NOT NULL
  AND (bought OR bought_by_member_id IS NOT NULL OR bought_at IS NOT NULL
       OR holiday IS NOT NULL OR totals_cleared_at IS NOT NULL);

-- ── Guard: person-list gifts never carry shared bought fields ───────────────
-- Also covers an older cached copy of the app that still writes gifts.bought,
-- and a bought Home item being moved onto a person's list.
CREATE OR REPLACE FUNCTION public.gifts_strip_shared_bought()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.recipient_member_id IS NOT NULL THEN
    NEW.bought := FALSE;
    NEW.bought_by_member_id := NULL;
    NEW.bought_at := NULL;
    NEW.holiday := NULL;
    NEW.totals_cleared_at := NULL;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS gifts_strip_shared_bought ON gifts;
CREATE TRIGGER gifts_strip_shared_bought
  BEFORE INSERT OR UPDATE ON gifts
  FOR EACH ROW EXECUTE FUNCTION public.gifts_strip_shared_bought();

-- ── Alerts + snapshot sync when a bought gift is edited or deleted ──────────
CREATE OR REPLACE FUNCTION public.gift_purchase_change_alerts()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  actor   UUID;
  changes TEXT[] := '{}';
  old_list TEXT;
  new_list TEXT;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    -- Keep every buyer's snapshot current (used if the gift is later deleted).
    UPDATE gift_purchases
    SET gift_name = NEW.name,
        gift_price = NEW.price,
        recipient_member_id = NEW.recipient_member_id,
        set_name = NEW.set_name
    WHERE gift_id = NEW.id;
  END IF;

  -- No signed-in user = system job (e.g. the holiday auto-clear). No alerts.
  IF auth.uid() IS NULL THEN
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
  END IF;

  SELECT id INTO actor
  FROM household_members
  WHERE user_id = auth.uid()::TEXT
    AND household_id = OLD.household_id
    AND invite_token IS NULL
  LIMIT 1;

  IF TG_OP = 'DELETE' THEN
    INSERT INTO gift_alerts (household_id, member_id, gift_id, gift_name, kind)
    SELECT p.household_id, p.buyer_member_id, OLD.id, OLD.name, 'deleted'
    FROM gift_purchases p
    WHERE p.gift_id = OLD.id
      AND p.cleared_at IS NULL
      AND p.buyer_member_id IS DISTINCT FROM actor;
    RETURN OLD;
  END IF;

  -- UPDATE: describe what changed, in plain words.
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    changes := changes || format('Name: %s → %s',
      COALESCE(NULLIF(OLD.name, ''), '(blank)'), COALESCE(NULLIF(NEW.name, ''), '(blank)'));
  END IF;
  IF NEW.price IS DISTINCT FROM OLD.price THEN
    changes := changes || format('Price: %s → %s',
      COALESCE('$' || to_char(OLD.price, 'FM999999990.00'), '(blank)'),
      COALESCE('$' || to_char(NEW.price, 'FM999999990.00'), '(blank)'));
  END IF;
  IF NEW.color_material IS DISTINCT FROM OLD.color_material THEN
    changes := changes || format('Color/material: %s → %s',
      COALESCE(NULLIF(OLD.color_material, ''), '(blank)'), COALESCE(NULLIF(NEW.color_material, ''), '(blank)'));
  END IF;
  IF NEW.size IS DISTINCT FROM OLD.size THEN
    changes := changes || format('Size: %s → %s',
      COALESCE(NULLIF(OLD.size, ''), '(blank)'), COALESCE(NULLIF(NEW.size, ''), '(blank)'));
  END IF;
  IF NEW.priority IS DISTINCT FROM OLD.priority THEN
    changes := changes || format('Priority: %s → %s',
      COALESCE(initcap(OLD.priority), '(none)'), COALESCE(initcap(NEW.priority), '(none)'));
  END IF;
  IF NEW.store IS DISTINCT FROM OLD.store THEN
    changes := changes || format('Store: %s → %s',
      COALESCE(NULLIF(OLD.store, ''), '(blank)'), COALESCE(NULLIF(NEW.store, ''), '(blank)'));
  END IF;
  IF NEW.link IS DISTINCT FROM OLD.link THEN
    changes := changes || 'Link changed'::TEXT;
  END IF;
  IF NEW.gift_date IS DISTINCT FROM OLD.gift_date THEN
    changes := changes || format('Date: %s → %s',
      COALESCE(to_char(OLD.gift_date, 'FMMM/FMDD/YYYY'), '(blank)'),
      COALESCE(to_char(NEW.gift_date, 'FMMM/FMDD/YYYY'), '(blank)'));
  END IF;
  IF NEW.set_name IS DISTINCT FROM OLD.set_name THEN
    changes := changes || format('Set: %s → %s',
      COALESCE(NULLIF(OLD.set_name, ''), '(none)'), COALESCE(NULLIF(NEW.set_name, ''), '(none)'));
  END IF;
  IF NEW.recipient_member_id IS DISTINCT FROM OLD.recipient_member_id THEN
    SELECT COALESCE((SELECT display_name || '''s list' FROM household_members WHERE id = OLD.recipient_member_id), 'Home list')
      INTO old_list;
    SELECT COALESCE((SELECT display_name || '''s list' FROM household_members WHERE id = NEW.recipient_member_id), 'Home list')
      INTO new_list;
    changes := changes || format('Moved from %s to %s', old_list, new_list);
  END IF;

  IF array_length(changes, 1) > 0 THEN
    INSERT INTO gift_alerts (household_id, member_id, gift_id, gift_name, kind, changes)
    SELECT p.household_id, p.buyer_member_id, NEW.id, COALESCE(NEW.name, OLD.name), 'modified', changes
    FROM gift_purchases p
    WHERE p.gift_id = NEW.id
      AND p.cleared_at IS NULL
      AND p.buyer_member_id IS DISTINCT FROM actor;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.gift_purchase_change_alerts() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS gifts_purchase_alerts_update ON gifts;
CREATE TRIGGER gifts_purchase_alerts_update
  AFTER UPDATE ON gifts
  FOR EACH ROW EXECUTE FUNCTION public.gift_purchase_change_alerts();

-- BEFORE DELETE so the purchases still point at the gift when we look them up
-- (the FK sets gift_id to NULL once the delete goes through).
DROP TRIGGER IF EXISTS gifts_purchase_alerts_delete ON gifts;
CREATE TRIGGER gifts_purchase_alerts_delete
  BEFORE DELETE ON gifts
  FOR EACH ROW EXECUTE FUNCTION public.gift_purchase_change_alerts();

-- ── Holiday auto-clear now reads gift_purchases ─────────────────────────────
-- After the holiday, delete the gift (off everyone's list) and the purchase
-- (out of the buyer's Bought/Received sections and total). Cleared and
-- received purchases are included. Home-list gifts are never deleted here.
CREATE OR REPLACE FUNCTION public.auto_clear_holiday_gifts(
  p_today DATE DEFAULT (now() AT TIME ZONE 'America/Los_Angeles')::date
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  yday  DATE := p_today - 1;
  ids   UUID[];
  total INTEGER := 0;
BEGIN
  SELECT array_agg(p.id) INTO ids
  FROM gift_purchases p
  LEFT JOIN household_members m ON m.id = p.recipient_member_id
  WHERE (p.holiday = 'birthday'
         AND m.birthday IS NOT NULL
         AND EXTRACT(MONTH FROM m.birthday) = EXTRACT(MONTH FROM yday)
         AND EXTRACT(DAY   FROM m.birthday) = EXTRACT(DAY   FROM yday))
     OR (p.holiday = 'christmas'
         AND EXTRACT(MONTH FROM p_today) = 12 AND EXTRACT(DAY FROM p_today) = 26)
     OR (p.holiday = 'anniversary'
         AND EXTRACT(MONTH FROM p_today) = 8 AND EXTRACT(DAY FROM p_today) = 10);

  IF ids IS NULL THEN
    RETURN 0;
  END IF;

  DELETE FROM gifts
  WHERE recipient_member_id IS NOT NULL
    AND id IN (SELECT gift_id FROM gift_purchases WHERE id = ANY(ids) AND gift_id IS NOT NULL);
  GET DIAGNOSTICS total = ROW_COUNT;

  DELETE FROM gift_purchases WHERE id = ANY(ids);

  RETURN total;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.auto_clear_holiday_gifts(DATE) FROM PUBLIC, anon, authenticated;
-- (The 'auto-clear-holiday-gifts' cron job from 064 keeps calling this; no change needed.)

-- ── Realtime: live updates across your own devices ──────────────────────────
-- Realtime applies RLS, so each user only receives their own rows.
DO $$
DECLARE t TEXT;
BEGIN
  IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
    FOREACH t IN ARRAY ARRAY['gift_purchases', 'gift_alerts', 'gift_budgets'] LOOP
      BEGIN
        EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', t);
      EXCEPTION WHEN duplicate_object THEN NULL;
      END;
    END LOOP;
  END IF;
END $$;
