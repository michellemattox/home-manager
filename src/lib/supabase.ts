import { createClient } from "@supabase/supabase-js";
import { Platform } from "react-native";
import type { Database } from "@/types/database.types";

const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY!;

// Use SecureStore on native, localStorage on web
function makeStorage() {
  if (Platform.OS === "web") {
    return undefined; // Supabase uses localStorage by default on web
  }
  // Lazy import so web bundle doesn't pull in SecureStore
  const SecureStore = require("expo-secure-store");
  return {
    getItem: (key: string) => SecureStore.getItemAsync(key),
    setItem: (key: string, value: string) =>
      SecureStore.setItemAsync(key, value),
    removeItem: (key: string) => SecureStore.deleteItemAsync(key),
  };
}

// NOTE: no custom `lock` is passed, on purpose. supabase-js picks `navigatorLock`
// on web (real cross-tab exclusion) and falls back to an in-process queue on
// native, which is what we want on both.
//
// We used to override web with a no-op lock because a React Strict Mode
// double-mount could orphan the navigator.locks handle and hang every Supabase
// request for 5s (the lockAcquireTimeout). That is fixed upstream as of
// @supabase/auth-js 2.99.2: on acquire timeout it now re-requests the lock with
// `{ steal: true }` rather than giving up (see its lib/locks.js, and
// supabase/supabase#42505).
//
// The no-op turned out to be worse than the bug it worked around. With no lock,
// two tabs — or one tab racing itself — can refresh the token concurrently; the
// slower request presents an already-rotated refresh token, Supabase treats that
// as reuse and revokes the entire token family, and the user is silently signed
// out with no way back in except a password they may never have set.
export const supabase = createClient<Database>(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: makeStorage(),
    autoRefreshToken: true,
    persistSession: true,
    detectSessionInUrl: Platform.OS === "web",
  },
});
