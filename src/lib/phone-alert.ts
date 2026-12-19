import { LocalNotifications } from "@capacitor/local-notifications";

/**
 * Shows an alert in the phone's notification shade, with BloodLyn's sound and icon, while
 * the app is open (Firebase shows its own only when the app is closed or in the background).
 * `extra` says what a tap opens (see NotificationTapHandler). Does nothing without permission.
 * BloodLyn has no small pop-ups inside the app for updates: every update is a real notification.
 */
export async function showPhoneAlert(title: string, body: string, extra: Record<string, unknown> = {}) {
  const perms = await LocalNotifications.checkPermissions();
  if (perms.display !== "granted") return;
  await LocalNotifications.schedule({
    notifications: [
      {
        title,
        body,
        largeBody: body,
        summaryText: "BloodLyn",
        id: Math.floor(Math.random() * 1000000),
        schedule: { at: new Date(Date.now() + 1000) },
        sound: "beep.wav",
        smallIcon: "ic_stat_bloodlyn",
        largeIcon: "splash_icon",
        iconColor: "#0474DC",
        attachments: [],
        actionTypeId: "",
        extra,
      },
    ],
  });
}
