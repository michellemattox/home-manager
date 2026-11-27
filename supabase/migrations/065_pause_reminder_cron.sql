-- ============================================================================
-- 065: Pause reminder emails
-- ============================================================================
-- Reminder emails are no longer used. Unschedule the cron job that calls the
-- send-reminders Edge Function (this also stops its Expo push notifications).
-- The function itself stays deployed, untouched, so this is reversible:
-- re-run the cron.schedule block from 043_hourly_reminder_cron.sql to resume.
-- Older job names are included in case any are still registered.
-- ============================================================================

SELECT cron.unschedule(jobid)
FROM cron.job
WHERE jobname IN ('hourly-reminders', 'daily-reminders', 'send-daily-reminders');

-- Confirm: should return no rows.
SELECT jobid, jobname FROM cron.job
WHERE jobname IN ('hourly-reminders', 'daily-reminders', 'send-daily-reminders');
