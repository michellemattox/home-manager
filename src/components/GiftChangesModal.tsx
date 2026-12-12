import React, { useMemo } from "react";
import { Modal, View, Text, TouchableOpacity, ScrollView, Pressable } from "react-native";
import type { Gift } from "@/types/app.types";

type Member = { id: string; display_name: string | null };

interface Props {
  visible: boolean;
  added: Gift[];
  modified: Gift[];
  members: Member[];
  onClose: () => void;
}

const giftName = (g: Gift) => g.name?.trim() || "Untitled gift";

/**
 * Home pop-up listing gifts other members added / modified since the viewer's
 * last visit, grouped by person:
 *   "Sean has added: X, Y, Z."
 *   "Sean has modified: A, B."
 */
export function GiftChangesModal({ visible, added, modified, members, onClose }: Props) {
  const groups = useMemo(() => {
    const byMember = new Map<string, { added: string[]; modified: string[] }>();
    const bucket = (id: string) => {
      let b = byMember.get(id);
      if (!b) {
        b = { added: [], modified: [] };
        byMember.set(id, b);
      }
      return b;
    };
    for (const g of added) bucket(g.added_by_member_id!).added.push(giftName(g));
    for (const g of modified) bucket(g.updated_by_member_id!).modified.push(giftName(g));
    return [...byMember.entries()].map(([id, b]) => ({
      id,
      name: members.find((m) => m.id === id)?.display_name || "Someone",
      ...b,
    }));
  }, [added, modified, members]);

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable
        className="flex-1 bg-black/40 items-center justify-center px-6"
        onPress={onClose}
      >
        {/* Inner Pressable swallows taps so only the backdrop closes the dialog. */}
        <Pressable
          className="w-full bg-white rounded-2xl p-5"
          style={{ maxWidth: 420, maxHeight: "80%" }}
          onPress={() => {}}
        >
          <View className="flex-row items-start justify-between mb-3">
            <Text className="flex-1 text-base font-bold text-gray-900 mr-3">
              🎁 Gift list updates
            </Text>
            <TouchableOpacity
              onPress={onClose}
              accessibilityRole="button"
              accessibilityLabel="Close"
              hitSlop={{ top: 10, bottom: 10, left: 10, right: 10 }}
              className="w-7 h-7 rounded-full bg-gray-100 items-center justify-center"
            >
              <Text className="text-gray-600 text-base font-semibold">✕</Text>
            </TouchableOpacity>
          </View>
          <ScrollView>
            {groups.map((g) => (
              <View key={g.id} className="mb-3">
                {g.added.length > 0 && (
                  <Text className="text-sm text-gray-800 mb-1">
                    <Text className="font-semibold">{g.name} has added: </Text>
                    {g.added.join(", ")}
                  </Text>
                )}
                {g.modified.length > 0 && (
                  <Text className="text-sm text-gray-800">
                    <Text className="font-semibold">{g.name} has modified: </Text>
                    {g.modified.join(", ")}
                  </Text>
                )}
              </View>
            ))}
          </ScrollView>
        </Pressable>
      </Pressable>
    </Modal>
  );
}
