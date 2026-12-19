import Constants from "expo-constants";
import * as Notifications from "expo-notifications";
import { AppState, Platform } from "react-native";
import { duetApi } from "./api";
import type { PairedHost } from "./types";

Notifications.setNotificationHandler({
  handleNotification: async () => {
    const isActive = AppState.currentState === "active";
    return {
      shouldShowAlert: !isActive,
      shouldShowBanner: !isActive,
      shouldShowList: !isActive,
      shouldPlaySound: !isActive,
      shouldSetBadge: false,
    };
  },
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

    const projectId =
      (Constants.expoConfig?.extra as { eas?: { projectId?: string } } | undefined)?.eas?.projectId ??
      Constants.easConfig?.projectId;
    if (!projectId) return;

    const tok = await Notifications.getExpoPushTokenAsync({ projectId }).catch(() => null);
    if (tok?.data) {
      await duetApi.registerPushToken(host, tok.data).catch(() => {});
    }
  } catch {
    // Non-fatal in simulators or without EAS projectId
  }
}

function safeNotificationCopy(kind: string, runTitle?: string): { title: string; body: string } {
  const safeTitle = (runTitle || "").replace(/[\r\n\t]+/g, " ").trim().slice(0, 64);
  switch (kind) {
    case "approval_needed":
      return {
        title: "Approval needed",
        body: safeTitle ? `${safeTitle} — Tap to review in Duet` : "Tap to review in Duet",
      };
    case "prompt_needed":
      return {
        title: "Input needed",
        body: safeTitle ? `${safeTitle} — Tap to respond in Duet` : "Tap to review in Duet",
      };
    case "rate_limited":
      return {
        title: "Rate limited",
        body: safeTitle ? `${safeTitle} — Paused due to rate limit` : "Tap to review in Duet",
      };
    case "run_completed":
      return {
        title: "Run completed",
        body: safeTitle || "Tap to review in Duet",
      };
    default:
      return {
        title: "Duet",
        body: "Tap to review in Duet",
      };
  }
}

export async function notifyLocalEvent(kind: string, runTitle?: string): Promise<void> {
  if (AppState.currentState === "active") return;
  try {
    const { title, body } = safeNotificationCopy(kind, runTitle);
    await Notifications.scheduleNotificationAsync({
      content: { title, body, sound: "default" },
      trigger: null,
    });
  } catch {
    // ignore if notification permission not granted
  }
}
