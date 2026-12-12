# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Start development server (web runs at localhost:8081)
npm start

# Start with cache cleared
npx expo start --clear

# Deploy an Edge Function (Docker not required)
SUPABASE_ACCESS_TOKEN=<token> npx supabase functions deploy <function-name> --project-ref sjtlmvcxcffftsdleftf --no-verify-jwt

# Push code (triggers Vercel auto-deploy)
git push origin master

# Type-check (NOT part of the build — see "TypeScript / Type Errors" below)
npm run typecheck

# Regenerate Supabase types from the live schema after a migration
SUPABASE_ACCESS_TOKEN=<token> npm run gen:types
```

There are no lint or automated test scripts. A `typecheck` script exists but is advisory only. This is an Expo/React Native app — **not Next.js**. Ignore any "use client" validation suggestions.

### TypeScript / Type Errors (read before "fixing" tsc output)
`npm run typecheck` reports **~374 errors, and that is expected — do NOT try to clear them by mass-editing.** They do not affect the build or runtime: Expo/Metro transpiles via Babel and never type-checks, so types are stripped at build time and the app runs fine.

Root cause (investigated 2026-07-13): postgrest-js's TypeScript inference resolves every `supabase.from(...).select(...)` to an internal `SelectQueryError<...>` union, which cascades into both the `as SomeType[]` return casts (TS2352/2345/2769/2339) **and** the query-builder args (`.eq`/`.insert`/`.update`). Confirmed:
- **Not** stale generated types — regenerating `database.types.ts` did not change the count.
- **Not** a supabase-js version lag — reproduced on 2.99.2 and 2.110.3.
- It's the *shape/scale* of the generated schema (30+ tables + relationships): a minimal 1-table `Database` type infers cleanly in this same tsconfig; the full one does not (a postgrest-js type-complexity limit).

Implications for anyone tempted to fix this:
- A cast-based cleanup **cannot** work — the query *builder* loses its types, so silencing errors would require typing the client as `any`, which removes all DB type-safety. Don't do it.
- A real fix means bisecting the generated schema type / applying a postgrest type-complexity workaround. It's editor-hygiene only, zero runtime urgency. Leave it unless explicitly asked to tackle it.
- Because of all this, when you add a feature, only verify that **your new code** introduces no *new* categories of error — don't be alarmed by the standing ~374.

## Architecture

### Stack
- **Expo SDK 55 / React Native 0.83** with **Expo Router v3** (file-based routing)
- **Supabase** for database, auth, and Edge Functions (Deno runtime)
- **NativeWind** (Tailwind CSS for React Native)
- **Zustand** for global state, **TanStack Query v5** for server state with AsyncStorage persistence
- **react-hook-form + zod** for form validation
- Deployed on **Vercel** (web) at `https://home-manager-michellemattoxs-projects.vercel.app`

### Routing & Auth Gate
`app/_layout.tsx` contains `AuthGate`, which runs on every route change and enforces:
- No session → redirect to `/(auth)/login`
- Session, no household → redirect to `/(auth)/onboarding`
- Session + household → redirect to `/(app)/(home)`
- **Exceptions**: `segments[0] === "join"` (invite flow) and `segments[0] === "reset-password"` (password recovery) are allowed through all gates

Two routes sit at the root, outside `(auth)` and `(app)`, because each must work both with and without a session:
- `app/join.tsx` — invite acceptance.
- `app/reset-password.tsx` — password recovery, see **Password Recovery** below.

When adding another such route, it needs allowing in **four** places in `app/_layout.tsx`, not one: the `session === null` branch, the `household` fast-path, the onboarding branch, and the `showLoading` expression. Miss `showLoading` and the screen renders as a permanent `LoadingScreen` for anyone who already has a household.

### Tab Structure (`app/(app)/_layout.tsx`)
8 tabs: **Home, Ideas, Tasks, Projects, Activity, Goals, Garden, Travel**. Services and Vendors are separate tab-bar entries but visually hidden (no label). Settings is a push screen from Home.

### Data Layer
All Supabase queries go through hooks in `src/hooks/`. Every hook follows the same pattern:
- `useQuery` for reads, `useMutation` for writes
- Mutations call `queryClient.invalidateQueries` on success to refresh dependent data
- `queryKey` arrays always include `householdId` so data is scoped per household

### Undo Pattern (deletes)
**Deletions** use an optimistic undo pattern via `src/stores/undoStore.ts`:
1. Optimistically remove item from the query cache
2. Schedule the real DB operation on a 2-second delay
3. Show `UndoToast` — if tapped, restore the item to cache and cancel the DB write
4. If a second delete arrives before the timer, the first one flushes immediately

Used by the delete hooks in `useRecurringTasks`, `useProjectTasks`, `useTasks`, `useGoals`, `useGarden`, `useServices`, `useIdeas`, `useTrips`.

### Cross-Off Pattern (completions)
**Completing** a task no longer uses the 2-second undo bar. Checking a task off keeps it visible with a **strikethrough** and writes to the DB immediately; tapping the button again ("✓ Undo") reverses the write. Managed by `src/stores/completedStore.ts` (session-only, not persisted):
- `markCompleted(id, undo)` flags the item crossed-off and registers how to reverse it; `runUncomplete(id)` runs that reversal on a second tap.
- The completion hooks (`useCompleteTask`, `useCompleteRecurringTask`, `useCompleteProjectChecklistItem`, `useCompleteTripChecklistItem`) deliberately **do not invalidate the active list query**, so the struck row stays until the next real refetch (pull-to-refresh / focus), when it drops off (or, for recurring, reappears with its advanced due date). They still invalidate dependent queries (completed lists, project/trip detail).
- Screens read `useCompletedStore((s) => s.ids)` to render struck rows and pass a `struck` prop to the task cards (Tasks tab: `LowLiftCard`/`StandaloneTaskCard`/`ProjectAdjacentCard`; Home: `RecurringTaskRow`/`OneOffTaskRow`/`ChecklistItemRow`). `useOverdueOrDueTodayCount` excludes struck ids.
- **Per-tab "Crossed-off items are invisible" filter**: `filterStore.hideCompleted` is a `Record<tabKey, boolean>` (persisted, each tab independent — keys `"tasks"`, `"home"`). When on, struck items are filtered out of that tab's lists. The project/trip **detail** screens keep their own pre-existing "Completed" section (struck-through + tap-to-uncomplete) and simply archive immediately now.

### Completed Checklist Items
When project/trip checklist items are marked done, they're archived to `completed_checklist_items` (not just toggled). The `useCompleteProjectChecklistItem` and `useCompleteTripChecklistItem` hooks handle archival. `useUncompleteChecklistItem` restores them to their original table with all metadata (owner, due date, checklist name).

### State Management
- `authStore` — Supabase session + user
- `householdStore` — current household, members list, current member, and `householdChecked` flag (set to `true` once the household lookup after login completes — used by AuthGate to avoid premature redirects)
- `notificationStore` — notification preferences (persisted via Zustand persist middleware). `notifyMemberIds` controls which members' tasks appear in notifications; supports multi-select with "all" + individual IDs
- `filterStore` — persistent member filter (`memberFilter: string[]`) shared across Home and Tasks tabs, persisted via Zustand + AsyncStorage. Empty array = show all
- `undoStore` — manages optimistic undo with 2-second delay (see Undo Pattern above). The `UndoToast` progress bar `DURATION` constant must stay in sync with this value.
- `customRemediesStore` — per-device store of user-added pest/disease remedies (Zustand + AsyncStorage). Keyed by issue name → string[] of remedies. Used by the Garden pest log to auto-append user-typed remedies back into the chip picker on the next visit.

### Supabase Client (`src/lib/supabase.ts`)
Platform-aware storage: `expo-secure-store` on native, `localStorage` on web. `detectSessionInUrl` is enabled for web to pick up auth tokens from URL hash after email invite redirects.

**No custom `lock` is passed — do not re-add one.** supabase-js picks `navigatorLock` on web and an in-process queue on native. There used to be a no-op lock override on web, to dodge a React Strict Mode double-mount orphaning the `navigator.locks` handle and hanging every request for 5s. That is fixed upstream in `@supabase/auth-js` 2.99.2, which now re-requests with `{ steal: true }` on acquire timeout. The no-op was the worse trade: with no lock, two tabs can refresh the token concurrently, the slower one presents an already-rotated refresh token, Supabase treats it as reuse and revokes the whole token family, and the user is silently signed out.

### Password Recovery
`app/reset-password.tsx` is one route serving both halves of the flow, branching on whether a session exists (after `authReady`, so the web hash has been consumed):
- **No session** → email form → `resetPasswordForEmail` with `redirectTo` = `window.location.origin + "/reset-password"` on web, `Linking.createURL("/reset-password")` on native. Both must be on the project's allowed redirect list (Supabase Dashboard → Authentication → URL Configuration).
- **Session** → new-password form → `updateUser({ password })`, then a deliberate `signOut()` (global scope, so a forwarded recovery email can't leave another session live) and back to login, which proves the new password works.

Getting there differs by platform: web fires a real `PASSWORD_RECOVERY` event once `detectSessionInUrl` consumes the hash; native's deep-link handler calls `setSession` directly, which emits `SIGNED_IN`, so `app/_layout.tsx` sniffs `type=recovery` out of the hash itself. Both are handled in `_layout.tsx`.

**Why this exists:** the invite flow (`invite-member`) onboards members via `inviteUserByEmail` / `generateLink`, neither of which sets a password — so invited members ride entirely on their refresh token. When that token dies they hit `signInWithPassword`, and Supabase answers "Invalid login credentials" for *no password set* exactly as it does for *wrong password*. `login.tsx` special-cases that string to point at the reset flow rather than repeating a dead end.

### Row-Level Security
All tables use RLS. The `is_household_member(household_id)` function is the main gate — it checks `household_members` for the current `auth.uid()`. Policies that deviate from this pattern are noted in the migration that creates them.

### Database Migrations
Sequential SQL files in `supabase/migrations/` (latest file is highest numbered — check `ls supabase/migrations/ | tail -1`). Run new migrations manually in the **Supabase SQL Editor** (the CLI `db` commands require Docker). Always create a new numbered file rather than editing existing ones.

**Data API grants (required since the 2026-10-30 Supabase change):** New `public`-schema tables are no longer auto-exposed to the Data API (PostgREST/GraphQL/supabase-js). Every `create table` must be followed immediately by `grant select, insert, update, delete on public.<table> to anon, authenticated;`. Grants gate table access; RLS still gates rows. Existing tables (001–050) are covered by `051_grant_data_api_access.sql`. Edge Functions use the service_role key and are unaffected.

### Edge Functions
Located in `supabase/functions/`. Deployed functions:
- **`invite-member`** — Sends invite email. For new users: `auth.admin.inviteUserByEmail`. For existing Supabase Auth users: `auth.admin.generateLink` (magic link). Returns `{ existingUser: true, actionLink }` for existing users; the app copies the invite token to clipboard instead of relying on the email.
- **`send-reminders`** — Member-first email digest + Expo push notifications. Loads all notification preferences, filters to members eligible at the current Pacific Time hour, then fetches and groups tasks. Members with no tasks get an "all caught up" email. Uses `last_digest_sent_at` for idempotency. **Paused since 2026-11-27** (migration 065 unschedules its cron job; the function is still deployed). To resume, re-run the `cron.schedule` block from `043_hourly_reminder_cron.sql`.
- **`generate-wow`** / **`garden-advisor`** / **`parse-task`** / **`identify-pest`** / **`garden-weather`** — AI-powered features using OpenAI/external APIs.
  - `garden-advisor` recs have a `recommendation` (short card text) and an optional `details` column (migration 055). For `harvest` recs, Claude fills `details` with 2-3 Zone 8b / season-aware succession-planting options (one-line benefit each). On the Home "Garden Today" card, **Accept → Tasks** routes to `(tasks)/new` with `prefillTitle` (= `action_label`) and `prefillNotes` (= `recommendation` + `details`) params; `new.tsx` seeds both the Low-Lift and Project-Adjacent forms from those params on mount.

Deploy with `--no-verify-jwt` (both functions are called with the user's session token but the function itself uses the service role key internally).

### Date/Time Conventions
- All date logic uses **Pacific Time** (America/Los_Angeles). See `src/utils/dateUtils.ts`.
- Times are stored and displayed in **12-hour format** (e.g., "9am", "2:30pm").
- `taskBadgeLabel()` produces compact date/time strings like "Overdue · 4/9 @ 9am" or "Tomorrow @ 2pm".
- The `send-reminders` edge function computes PT hours/days via `Intl.DateTimeFormat`.
- **4-tier due date system**: `dueTier()` returns `"overdue" | "due_today" | "due_tomorrow" | "due_soon" | null`. Badge variants map to: overdue→danger (red), due_today→orange, due_tomorrow→yellow, due_soon→green.

### Frequency / Repeat Picker
`src/components/ui/RepeatPicker.tsx` provides `RepeatPickerModal` for selecting task repeat frequency. Returns `{ frequencyType, frequencyDays, label }`. Frequency types are the DB enum: `daily | weekly | monthly | yearly | custom | no_repeat`. Sub-options include day-of-week multi-select, day-of-month (week + day), and custom (number + unit).

### Rich Text Notes
Activity (trip) notes and Garden pest logs support rich text via `react-native-pell-rich-editor`. Components:
- `RichTextEditor` — toolbar with Bold, Italic, Underline, Ordered List, Bullet List
- `RichTextViewer` — renders HTML (WebView on native, `dangerouslySetInnerHTML` on web)
- `plainTextToHtml()` / `htmlToPlainText()` — conversion utilities for migrating existing plain text notes
- Notes are stored as HTML in the `notes` column
- When opening an editor for a record that predates rich text, wrap the existing value with `plainTextToHtml(log.notes ?? "")` in your reset/initializer — the helper is a no-op if the value already contains HTML tags.

### Home Page Data Aggregation
The Home screen (`app/(app)/(home)/index.tsx`) pulls data from multiple tabs:
- Recurring tasks and one-off tasks from the Tasks tab
- Projects with due dates from the Projects tab
- Project checklist items (via `useAllProjectTasks`) and trip checklist items (via `useAllTripTasks`)
- Service records with computed next-due dates
- Each item shows a source type label (Task, Project, Activity) and a Done button for inline completion

Items in every tier (Needs Attention, Due Today, Due Tomorrow, Coming Up) flow through a tagged-union `HomeItem` type and the `sortItems` comparator: **date first** (YYYY-MM-DD lex via `getItemDate`) then **time within date** (`parseTimeToMinutes` → `-1` for no-time, so untimed items sort to the top of their date group). Project cards (`expected_date`) interleave with tasks instead of pinning to the top — any code that spreads project cards in front of `buildTierItems` must end the array with `.sort(sortItems)`.

### Pull-to-Refresh
Two parallel implementations because RN's `RefreshControl` doesn't fire touch gestures on Android Chrome / PWA:
- **Native** uses `RefreshControl` + `useAppRefresh` (`src/hooks/useAppRefresh.ts`), which calls `qc.refetchQueries({ type: "active" })` so the spinner stays up until data has actually round-tripped (don't use `invalidateQueries` here — its promise resolves before refetches finish in some cases).
- **Web** uses `WebPullToRefresh` (`src/components/WebPullToRefresh.tsx`), a document-level touch listener mounted in `app/(app)/_layout.tsx`. On release, it does `window.location.replace(url + "?_r=" + Date.now())` — `location.reload()` can be served from bfcache/disk cache on PWAs, which is why the green-circle overlay was previously appearing without an actual refresh.

### Goals — Recurring Period Buttons
Recurring goals on the Goals tab show two action buttons per card: **Week Achieved** (indigo, ✓) and **Week Missed** (rose, 😞). Both call `useCompleteGoalPeriod`; pass `missed: true` for the miss path. The auto-inserted `goal_updates` body comes from `buildPeriodMessage(freqType, freqDays, dueDate, missed)` and is frequency-aware: "Goal achieved/was not achieved for the week of …", "for April 2026", "for 2026", etc. Both paths advance `due_date` to the next cycle. Only the achieved path triggers the celebration animation + success haptic.

Deleting a period update from the Edit Update modal: detected by `PERIOD_UPDATE_RE` matching the body. Goes through `useDeleteGoalPeriodUpdate` (no undo toast — the rollback IS the recovery), which deletes the row AND rolls `due_date` back one period via `previousPeriodDate`. Regular (user-typed) updates fall through to `useDeleteGoalUpdate` with the standard 2-second undo flow. Caveat: the rollback always subtracts one period from the current `due_date`, so deleting a non-most-recent period update will land the goal in the wrong cycle — fix would be to add a `period_due_date` column on `goal_updates`.

### Auto-Save Pattern
Task edit modals (low-lift, standalone, project-adjacent) in the Tasks tab use a 3-second debounced auto-save:
- `useRef` tracks the initial values when the modal opens (`llInitialRef`, `stInitialRef`, `paInitialRef`)
- A `useEffect` watches all editable fields, compares against initial values for dirty detection
- On dirty, sets a 3-second timeout to call the save function; clears previous timeout on each change
- "Done" button flushes any pending save immediately before closing
- After save, the initial ref is updated to the new values so the next dirty check works correctly

### Multi-Select Filter Pattern
Member filters across Home and Tasks tabs use `filterStore` (Zustand + AsyncStorage) for persistence. The store provides `memberFilter: string[]` (empty = All), `toggleMember(id)`, and `setMemberFilter(ids)`. Settings "Notify me about" has a "Select Multiples" checkbox that toggles between single-select (one at a time) and multi-select (combine "All" + individuals).

Gift filters use the same pattern via `src/stores/giftFilterStore.ts` (`recipientFilter`, `sortMode`, `filtersOpen` persisted; search text is session-only).

### Gift Holidays (migration 064)
Marking a **person-list** gift Bought opens a holiday pop-up (Birthday / Christmas / Anniversary / Other). Since migration 066 the holiday lives on the buyer's private `gift_purchases` row, not on `gifts` (see below). The shared Home list never gets one.
- **Auto-clear**: `auto_clear_holiday_gifts()` runs from pg_cron daily at 08:15 UTC (just after midnight PT): Birthday purchases the day after the recipient's `household_members.birthday` (month/day only, year 2000 placeholder, edited in Settings → Members), Christmas on Dec 26, Anniversary on Aug 10. It DELETES both the gift (off everyone's list) and the purchase.

### Private Gift Purchases, Alerts & Budgets (migration 066)
**Bought status on person lists is private per buyer.** It's stored in `gift_purchases` (one row per gift + buyer), and RLS lets only the buyer read it (`current_member_ids()` helper, not `is_household_member`). Nobody else can tell an item was bought: not in the UI, the API, or realtime.
- **The shared Home list is unchanged.** It still uses `gifts.bought / bought_by_member_id / bought_at / totals_cleared_at`, visible to everyone. Trigger `gifts_strip_shared_bought` wipes those fields on any person-list row, which also defends against stale cached clients writing `gifts.bought`. Use `useMarkGiftBought` / `useMarkGiftSetBought` for Home-list gifts only. Person lists use `useBuyGifts` / `useUnbuyGifts` / `useUpdateGiftPurchase`.
- **Sections (per viewer)**: Not Yet Bought → Bought → Received. A purchase with `received_at` set goes in Received; "Received?" is per item, including within sets. Undo: uncheck Received → Bought; tap "✓ Bought" → Not Yet Bought (deletes the purchase). Home-list items always stay in the top section with their shared badge.
- **Clear** (`useClearGiftHolidays`) only stamps `cleared_at` on *your* purchases. That hides them from your sections and total, and the gift stays on everyone else's list until the holiday auto-clear deletes it. "No holiday / Home list" also keeps the old shared Home-list behavior (`totals_cleared_at`).
- **Snapshot**: `gift_purchases.gift_id` is `ON DELETE SET NULL`, and the row keeps `gift_name / gift_price / recipient_member_id / set_name` (kept in sync by trigger). If someone deletes a gift you bought, it stays in your Bought section and total as an "orphan" card (synthetic id `purchase:<id>` in the screen). Deleting a gift *you* bought also deletes your own purchase.
- **Alerts**: trigger `gift_purchase_change_alerts` writes `gift_alerts` rows when someone *other than the buyer* edits a tracked field or deletes a bought, uncleared gift. These show as a dismissible banner at the top of the Gifts tab. System jobs (`auth.uid()` null, e.g. the cron) never alert.
- **Total** = bought Home-list items (from `gifts`) + your uncleared purchases (live gift price, or snapshot once deleted). Received items still count.
- **Budgets** (`gift_budgets`): private, one per member per holiday, no year (holiday totals reset via auto-clear). Each budget line shows that holiday's spend vs. budget: normal under 90%, orange 90% to under 100%, red at 100%+. The button reads "Create Budget" until one exists, then "Edit Budget"; tapping a budget line edits that one.

### Gift Change Pop-up & Badges (migration 067)
On each **visit**, Home pops up "Sean has added: … / Sean has modified: …" for gifts other members changed since the viewer's last visit, and the Gifts tab badges those items **New** / **Recently Modified** for that visit only.
- `gifts.updated_at / updated_by_member_id` are stamped by the `gifts_stamp_modified` BEFORE UPDATE trigger, but only when a visible field changes (name, price, store, priority, color, size, link, date, set, list). Bought/holiday edits never stamp, so nothing hints at a purchase. "Added" uses `created_at` + `added_by_member_id`.
- Last-seen lives in `member_gift_seen` (no Data API grants) and is touched only through RPC `mark_gifts_seen(p_member_id)`, which returns the previous time and stores now().
- `useGiftSeenSession` (mounted in `app/(app)/_layout.tsx`) starts a visit at launch, and again on returning after ≥10 min in the background (`NEW_VISIT_AFTER_MS`). It also stamps on going to the background. The visit's `since` lives in `giftSessionStore` (in memory, **not persisted**). `useGiftChanges(gifts, memberId)` does the added/modified split.
- Home evaluates the pop-up once per visit: the first time Home is focused with gift data fetched after the visit started. Nothing to report → it's marked done, so mid-visit changes never pop up later (they still get badges).

### Garden On/Off (migration 064)
`garden_areas.is_active` is toggled from the Switch on each garden card (`useSetGardenAreaActive`). `recurring_tasks.garden_area_id` / `tasks.garden_area_id` link a task to a garden via the optional `GardenPicker` in the task forms. `useTasks` / `useRecurringTasks` embed `garden_area:garden_areas(is_active)` and drop off-garden rows via `withoutSwitchedOffGardens` (which also strips the join), so they vanish from Home, Tasks and the overdue badge; `send-reminders` skips them too, and Home's watering card skips off gardens. Switching a garden back on fast-forwards its overdue recurring tasks with `firstFutureOccurrence`.

### Task Date Fields (`DateInput preferToday`)
Task/checklist date fields pass `preferToday`: tapping into the field or opening the calendar snaps an empty or past date to today (PT), so the picker opens on today. Future dates are untouched.

### useAutoSave Serializes Saves
`useAutoSave` runs one save at a time (`inFlightRef`) and re-checks dirtiness after waiting. This is what prevents duplicate gifts: the new-gift draft's first save is an INSERT, and a second save (debounce, close flush, app resume) that started before it returned used to insert again. The gift draft id lives in a ref (`newGiftDraftIdRef`), not state, for the same reason.

### Cross-Tab Back Navigation
`src/stores/navStore.ts` keeps two values: `lastTabRoute` (the tab the user is currently on) and `previousTabRoute` (the tab before that). `src/hooks/useTrackLastTab.ts` is mounted in `app/(app)/_layout.tsx` and updates them whenever `useSegments()` resolves to a tab index (e.g. `["(app)", "(home)"]`, length 2). Detail screens override the Back chevron:

- `app/(app)/(projects)/[id].tsx` and `app/(app)/(activity)/[id].tsx` define `handleBack = () => router.replace(lastTabRoute)` so Back returns to wherever the user came from.
- `app/(app)/(tasks)/index.tsx` opens a modal in-place when arriving via `?openTaskId` / `?openStandaloneId` / `?focus` (deep links from Home). The deep-link effects set `cameFromDeepLink.current = true`; closing the modal calls `router.replace(previousTabRoute)` so the user returns to Home instead of being stranded on the Tasks tab.

### Time Inputs
`src/utils/dateUtils.ts` exports two normalizers — they have non-interchangeable roles:

- `normalizeTimeTo24h(input)` → `"HH:MM:SS"` or `null`. Accepts `"6pm"`, `"8am"`, `"5 PM"`, `"2:30pm"`, `"18:00"`, `"18:00:00"`. **Always use this before writing to Postgres `TIME` columns** (`time_of_day` on `recurring_tasks`, `due_time` on `tasks`). Postgres TIME rejects the bare `"6pm"` form.
- `normalizeTimeTo12h(input)` → compact display string like `"6pm"` / `"2:30pm"`. Use for rendering only.

### Recurring Task Save Invariant
When saving a recurring task (both `app/(app)/(tasks)/index.tsx` `doSaveLowLift` and `app/(app)/(tasks)/new.tsx` `onSubmitLowLift`), `next_due_date` is computed via `firstFutureOccurrence(freqType, freqDays, anchorLocal, rule)` from `src/utils/scheduleUtils.ts`. This always returns a date ≥ today, walking forward from the anchor by the cadence step until reaching today (or using the rule's first matching day-of-week / Nth-weekday). Never write `next_due_date = anchor` directly — editing a past-anchored task would snap the badge backwards.

### Vendor Sync to Project Edit Modal
The project Edit modal vendor chip picker reads from `usePreferredVendors(household?.id)`. To keep it fresh when vendors are added elsewhere:

- `app/(app)/(projects)/[id].tsx` declares `const qc = useQueryClient()` **before** the `useFocusEffect` that invalidates `["preferred_vendors", householdId]` and calls `refetchVendors()` — declaring after produced a "Cannot access 'ce' before initialization" TDZ crash in production builds.
- The Edit-modal seeding `useEffect` also calls `refetchVendors()` when `showEditModal` flips to true.
- Direct `supabase.from("preferred_vendors").insert(...)` calls (e.g. the inline "Other" vendor path) must `qc.invalidateQueries({ queryKey: ["preferred_vendors", householdId] })` themselves since they bypass `useAddPreferredVendor`.
- The Vendors tab `handleSave` awaits `qc.invalidateQueries(...)` before closing the modal so the "From Service History" list reflects the move into "My Vendors" immediately.

### Monthly Scorecard
`src/hooks/useSeasonScore.ts` counts completed projects by `completed_at` — the `projects` table has no `updated_at` column, so an earlier version that filtered on `updated_at` always returned 0. Project `completed_at` is set in `app/(app)/(projects)/[id].tsx` `handleStatusChange` when status flips to `completed`/`finished`.

### Personal Task Privacy
`recurring_tasks` and `tasks` tables have an `is_personal` boolean column. When `is_personal` is true, the task is only visible to the assigned member. Filtering is done client-side via the `isVisible(assignedMemberId, isPersonal)` helper in Home and Tasks tabs. Edit modals expose a "Personal Task" Switch toggle.

### Realtime
`src/hooks/useRealtimeInvalidate.ts` subscribes to Supabase realtime channels and invalidates relevant query keys when rows change. `useHomeRealtime` is an alias for the global realtime hook.

### Path Alias
`@/*` maps to `src/*` (configured in `tsconfig.json` and `babel.config.js`). Use `@/lib/supabase`, `@/hooks/useHousehold`, etc.

### Type Files
- `src/types/database.types.ts` — Auto-generated Supabase types. Update manually when adding columns.
- `src/types/app.types.ts` — Composed/derived types used throughout the app (e.g. `ProjectWithOwners`, `TripWithTasks`).

### Local Catalogs (PNW / Seattle Zone 8b)
`src/lib/seattlePestData.ts` exports `PNW_PESTS`, `PNW_DISEASES`, `PNW_DEFICIENCIES` — each an array of `{ name, remedies[] }` sourced from WSU / OSU / Tilth Alliance guidance. Use `getCatalogFor(logType)` to get the right list for a Pest-log type, and `getRemediesFor(name)` to look up default remedies. The Garden pest form combines catalog remedies with user-added ones from `customRemediesStore` to build its Remedy chip picker.

### Chip Picker + Custom Fallback Pattern
Used in the Garden pest log (Name and Remedy fields). Two pieces:
1. Render a row of chips from a catalog; tapping a chip calls `setState(chip.value)`.
2. Below the chips, show a plain `<Input>` bound to the same state. A chip is "selected" iff `state === chip.value`. The user can tap a chip OR type freely; typing deselects all chips automatically.

This keeps state simple (one string, no separate "custom mode" flag) and handles AI auto-fill cleanly (the returned name either matches a chip or simply shows in the input).

### Key Data Model Notes
- `ideas` use `topic_id` as `household_id` (legacy column name — not a real topic foreign key)
- `household_invites` has `UNIQUE(household_id, email)` — delete the existing record before re-inviting the same email
- `household_members` has an `invite_token` column used for pending placeholder rows; filter with `.is("invite_token", null)` to get real members
- Service records have a `frequency` column (`monthly | quarterly | bi-annually | yearly`) used to compute next-due dates client-side on the Home dashboard
