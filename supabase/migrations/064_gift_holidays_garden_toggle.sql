-- ============================================================================
-- 064: Gift holidays + birthdays auto-clear, and garden on/off for tasks
-- ============================================================================
-- Gifts
-- • gifts.holiday — which occasion a bought gift is for. Set from the pop-up
--   when a person-list item is marked Bought (the shared Home list never gets
--   one). NULL = not tagged (every gift bought before this migration).
-- • household_members.birthday — only month/day matter; the year is ignored.
-- • auto_clear_holiday_gifts() runs daily from pg_cron just after midnight PT
--   and DELETES bought, holiday-tagged gifts on person lists:
--     birthday    → the day after the recipient's birthday
--     christmas   → Dec 26
--     anniversary → Aug 10
--   Deleting the row is what clears the buyer's running total (the total is
--   summed from bought rows client-side).
--
-- Garden
-- • garden_areas.is_active — the on/off switch. Off = that garden's tasks
--   disappear from Home, Tasks and reminder emails until it's switched back on.
-- • recurring_tasks.garden_area_id / tasks.garden_area_id — optional link from
--   a task to a garden. ON DELETE SET NULL so deleting a garden keeps its tasks.
--
-- Purely additive: new nullable/defaulted columns, one function, one cron job.
-- ============================================================================

-- ── Gifts ───────────────────────────────────────────────────────────────────
ALTER TABLE gifts ADD COLUMN IF NOT EXISTS holiday TEXT
  CHECK (holiday IN ('birthday', 'christmas', 'anniversary', 'other'));

ALTER TABLE household_members ADD COLUMN IF NOT EXISTS birthday DATE;

-- Seed the two known birthdays (year is a placeholder; only month/day is used).
UPDATE household_members SET birthday = DATE '2000-11-22'
  WHERE display_name ILIKE 'Michelle%' AND birthday IS NULL;
UPDATE household_members SET birthday = DATE '2000-11-23'
  WHERE display_name ILIKE 'Sean%' AND birthday IS NULL;

CREATE OR REPLACE FUNCTION public.auto_clear_holiday_gifts(
  p_today DATE DEFAULT (now() AT TIME ZONE 'America/Los_Angeles')::date
) RETURNS INTEGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  yday    DATE := p_today - 1;
  total   INTEGER := 0;
  n       INTEGER;
BEGIN
  -- Birthday gifts: the day after the recipient's birthday.
  DELETE FROM gifts g
  USING household_members m
  WHERE g.bought
    AND g.holiday = 'birthday'
    AND g.recipient_member_id = m.id
    AND m.birthday IS NOT NULL
    AND EXTRACT(MONTH FROM m.birthday) = EXTRACT(MONTH FROM yday)
    AND EXTRACT(DAY   FROM m.birthday) = EXTRACT(DAY   FROM yday);
  GET DIAGNOSTICS n = ROW_COUNT; total := total + n;

  -- Christmas gifts: Dec 26.
  IF EXTRACT(MONTH FROM p_today) = 12 AND EXTRACT(DAY FROM p_today) = 26 THEN
    DELETE FROM gifts
    WHERE bought AND holiday = 'christmas' AND recipient_member_id IS NOT NULL;
    GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  END IF;

  -- Anniversary gifts: Aug 10.
  IF EXTRACT(MONTH FROM p_today) = 8 AND EXTRACT(DAY FROM p_today) = 10 THEN
    DELETE FROM gifts
    WHERE bought AND holiday = 'anniversary' AND recipient_member_id IS NOT NULL;
    GET DIAGNOSTICS n = ROW_COUNT; total := total + n;
  END IF;

  RETURN total;
END;
$$;

-- Only the cron job (runs as postgres) should call this.
REVOKE EXECUTE ON FUNCTION public.auto_clear_holiday_gifts(DATE) FROM PUBLIC, anon, authenticated;

-- 08:15 UTC = 12:15am PST / 1:15am PDT — always just after midnight Pacific.
SELECT cron.unschedule(jobid) FROM cron.job WHERE jobname = 'auto-clear-holiday-gifts';
SELECT cron.schedule(
  'auto-clear-holiday-gifts',
  '15 8 * * *',
  $$ SELECT public.auto_clear_holiday_gifts(); $$
);

-- ── Garden on/off + task link ───────────────────────────────────────────────
ALTER TABLE garden_areas ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE recurring_tasks ADD COLUMN IF NOT EXISTS garden_area_id UUID
  REFERENCES garden_areas(id) ON DELETE SET NULL;
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS garden_area_id UUID
  REFERENCES garden_areas(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_recurring_tasks_garden_area
  ON recurring_tasks(garden_area_id) WHERE garden_area_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_tasks_garden_area
  ON tasks(garden_area_id) WHERE garden_area_id IS NOT NULL;
