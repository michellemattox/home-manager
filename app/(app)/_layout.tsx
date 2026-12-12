import React from "react";
import { Tabs, router } from "expo-router";
import { Text, View } from "react-native";
import { useNotificationScheduler } from "@/hooks/useNotificationScheduler";
import { useOverdueOrDueTodayCount } from "@/hooks/useRecurringTasks";
import { useHouseholdStore } from "@/stores/householdStore";
import { useGlobalRealtime } from "@/hooks/useRealtimeInvalidate";
import { useTrackLastTab } from "@/hooks/useTrackLastTab";
import { useGiftSeenSession } from "@/hooks/useGiftChanges";
import { useAuthStore } from "@/stores/authStore";
import { WebPullToRefresh } from "@/components/WebPullToRefresh";

// Tapping a tab while inside a nested screen (e.g. an activity detail) should
// always pop back to that tab's index. Expo Router's default Tabs doesn't do
// this on Android, so we dismiss any stacked screens on every tab press.
const popToTabRoot = {
  tabPress: () => {
    try {
      router.dismissAll();
    } catch {
      // No stack to dismiss — that's fine, default tab switch handles it.
    }
  },
};

function TabIcon({ emoji, label, focused }: { emoji: string; label: string; focused: boolean }) {
  return (
    <View className="items-center pt-1">
      <Text style={{ fontSize: 20 }}>{emoji}</Text>
      <Text
        className={`text-xs mt-0.5 ${focused ? "text-blue-600 font-semibold" : "text-gray-400"}`}
      >
        {label}
      </Text>
    </View>
  );
}

function TasksTabIcon({ focused }: { focused: boolean }) {
  const householdId = useHouseholdStore((s) => s.household?.id);
  const count = useOverdueOrDueTodayCount(householdId);
  return (
    <View className="items-center pt-1">
      <View>
        <Text style={{ fontSize: 20 }}>🔔</Text>
        {count > 0 && (
          <View className="absolute -top-1 -right-2 bg-red-500 rounded-full min-w-[16px] h-4 items-center justify-center px-0.5">
            <Text className="text-white text-xs font-bold">{count > 9 ? "9+" : count}</Text>
          </View>
        )}
      </View>
      <Text
        className={`text-xs mt-0.5 ${focused ? "text-blue-600 font-semibold" : "text-gray-400"}`}
      >
        Tasks
      </Text>
    </View>
  );
}

export default function AppLayout() {
  const householdId = useHouseholdStore((s) => s.household?.id);

  // Schedule local notifications for the authenticated user.
  useNotificationScheduler();

  // Single global realtime subscription — covers all tabs so any screen
  // reflects inserts/updates/deletes from other household members instantly.
  useGlobalRealtime(householdId);

  // Track which tab the user was last on so detail screens can return there.
  useTrackLastTab();

  // Start a gift "visit": loads when this member last saw the app, so Home can
  // pop up what others added/modified and Gifts can badge those items.
  const userId = useAuthStore((s) => s.user?.id);
  const memberId = useHouseholdStore((s) => s.members.find((m) => m.user_id === userId)?.id);
  useGiftSeenSession(memberId);

  return (
    <>
      <WebPullToRefresh />
      <Tabs
      initialRouteName="(home)"
      screenOptions={{
        headerShown: false,
        tabBarStyle: {
          height: 80,
          paddingBottom: 8,
          paddingTop: 4,
          borderTopColor: "#e5e7eb",
        },
        tabBarShowLabel: false,
      }}
    >
      <Tabs.Screen
        name="(home)"
        listeners={popToTabRoot}
        options={{
          tabBarIcon: ({ focused }) => (
            <TabIcon emoji="🏠" label="Home" focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="(ideas)"
        listeners={popToTabRoot}
        options={{
          tabBarIcon: ({ focused }) => (
            <TabIcon emoji="💡" label="Ideas" focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="(tasks)"
        listeners={popToTabRoot}
        options={{
          tabBarIcon: ({ focused }) => <TasksTabIcon focused={focused} />,
        }}
      />
      <Tabs.Screen
        name="(projects)"
        listeners={popToTabRoot}
        options={{
          tabBarIcon: ({ focused }) => (
            <TabIcon emoji="🏗️" label="Projects" focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="(activity)"
        listeners={popToTabRoot}
        options={{
          tabBarIcon: ({ focused }) => (
            <TabIcon emoji="🗓️" label="Activity" focused={focused} />
          ),
        }}
      />
      <Tabs.Screen
        name="(gifts)"
        listeners={popToTabRoot}
        options={{
          tabBarIcon: ({ focused }) => (
            <TabIcon emoji="🎁" label="Gifts" focused={focused} />
          ),
        }}
      />
      {/* Hidden tabs — Goals + Garden are now Home buttons, others moved into */}
      {/* Projects sub-tabs or Home settings */}
      <Tabs.Screen name="(goals)" options={{ href: null }} />
      <Tabs.Screen name="(foster)" options={{ href: null }} />
      <Tabs.Screen name="(garden)" options={{ href: null }} />
      <Tabs.Screen name="(travel)" options={{ href: null }} />
      <Tabs.Screen name="(services)" options={{ href: null }} />
      <Tabs.Screen name="(vendors)" options={{ href: null }} />
      <Tabs.Screen name="settings" options={{ href: null }} />
    </Tabs>
    </>
  );
}
