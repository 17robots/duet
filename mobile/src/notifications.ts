import * as Notifications from "expo-notifications";
import { Platform } from "react-native";
import { duetApi } from "./api";
import type { PairedHost } from "./types";

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: false,
  }),
});

export async function registerPushForHost(host: PairedHost): Promise<void> {
  try {
    if (Platform.OS === "android") {
      await Notifications.setNotificationChannelAsync("duet-alerts", {
        name: "Duet Alerts",
        importance: Notifications.AndroidImportance.HIGH,
      });
    }
    const existing = await Notifications.getPermissionsAsync();
    let status = existing.status;
    if (status !== "granted") {
      const asked = await Notifications.requestPermissionsAsync();
      status = asked.status;
    }
    if (status !== "granted") return;

    const tok = await Notifications.getExpoPushTokenAsync().catch(() => null);
    if (tok?.data) {
      await duetApi.registerPushToken(host, tok.data).catch(() => {});
    }
  } catch {
    // Non-fatal in simulators or without EAS projectId
  }
}

export async function notifyLocalEvent(title: string, body: string): Promise<void> {
  try {
    await Notifications.scheduleNotificationAsync({
      content: { title, body, sound: "default" },
      trigger: null,
    });
  } catch {
    // ignore if notification permission not granted
  }
}
