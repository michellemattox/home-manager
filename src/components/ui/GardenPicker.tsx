import React from "react";
import { View, Text, TouchableOpacity } from "react-native";
import { useHouseholdStore } from "@/stores/householdStore";
import { useGardenAreas } from "@/hooks/useGardenMap";

/**
 * Optional "Garden" chip picker for task forms. Lists whatever gardens exist
 * (live from garden_areas). A task linked to a garden disappears from Home and
 * Tasks while that garden is switched off on the Garden tab.
 * Renders nothing when the household has no gardens.
 */
export function GardenPicker({
  value,
  onChange,
}: {
  value: string | null;
  onChange: (areaId: string | null) => void;
}) {
  const householdId = useHouseholdStore((s) => s.household?.id);
  const { data: areas = [] } = useGardenAreas(householdId);
  if (areas.length === 0) return null;

  const chip = (key: string, label: string, active: boolean, onPress: () => void) => (
    <TouchableOpacity
      key={key}
      onPress={onPress}
      className={`px-3 py-1.5 rounded-full border ${
        active ? "bg-green-700 border-green-700" : "bg-white border-gray-200"
      }`}
    >
      <Text className={`text-sm font-medium ${active ? "text-white" : "text-gray-700"}`}>
        {label}
      </Text>
    </TouchableOpacity>
  );

  return (
    <View className="mb-4">
      <Text className="text-sm font-medium text-gray-700 mb-2">Garden (optional)</Text>
      <View className="flex-row flex-wrap gap-2">
        {chip("none", "None", value == null, () => onChange(null))}
        {areas.map((a) =>
          chip(
            a.id,
            `🌱 ${a.name}${a.is_active === false ? " (off)" : ""}`,
            value === a.id,
            () => onChange(a.id)
          )
        )}
      </View>
    </View>
  );
}
