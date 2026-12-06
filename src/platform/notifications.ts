// Daily reminder notifications (SPEC §5.4), Android app only.
// The plan (see model/reminders.ts) is redone when the app starts, when it is
// left, and when reminder settings change.

import { isNativeApp } from './files'
import { keepAliveReminder, planReminders, REMINDER_DAYS } from '../model/reminders'
import { loadSettings } from '../model/settings'

const FIRST_ID = 1001
/** One per planned day, plus the "open me" nudge after them. */
const IDS = Array.from({ length: REMINDER_DAYS + 1 }, (_, i) => FIRST_ID + i)

/**
 * Silent: no sound, no vibration, no pop-up over other apps. The notification
 * just appears in the status bar and the notification list. (Android fixes a
 * channel's settings when it is first created; the user can change them in
 * Android Settings → Apps → Chess Repertoire → Notifications.)
 */
const CHANNEL = { id: 'reminders-quiet', name: 'Training reminders', description: 'Daily reminder when positions are due', importance: 2 as const, vibration: false, lights: false }

let running: Promise<void> = Promise.resolve()

/** Replace the scheduled reminders with a fresh plan (or none, if switched off). */
export function rescheduleReminders(): Promise<void> {
  // One at a time, so two quick calls cannot interleave.
  running = running.then(doReschedule).catch(() => {
    // Reminders are best effort; never break the app over them.
  })
  return running
}

async function doReschedule(): Promise<void> {
  if (!isNativeApp) return
  const { LocalNotifications } = await import('@capacitor/local-notifications')
  await LocalNotifications.cancel({ notifications: IDS.map((id) => ({ id })) })
  const settings = await loadSettings()
  if (!settings.reminderOn) return
  if ((await LocalNotifications.checkPermissions()).display !== 'granted') return
  await LocalNotifications.createChannel(CHANNEL)
  const plan = [...(await planReminders(settings.reminderTime, settings.newPerDay)), keepAliveReminder(settings.reminderTime)]
  await LocalNotifications.schedule({
    notifications: plan.map((r, i) => ({
      id: IDS[i],
      title: r.title,
      body: r.body,
      // A few minutes late is fine for a daily nudge; exact alarms need an
      // extra Android permission.
      schedule: { at: r.at, allowWhileIdle: true },
      isExactNotification: false,
      smallIcon: 'ic_stat_notify',
      channelId: CHANNEL.id,
      iconColor: '#5b8def',
    })),
  })
}

export type PermissionResult = 'granted' | 'denied' | 'unsupported'

/** Ask Android for permission to show notifications (asked once; later only in system settings). */
export async function askNotificationPermission(): Promise<PermissionResult> {
  if (!isNativeApp) return 'unsupported'
  const { LocalNotifications } = await import('@capacitor/local-notifications')
  let status = await LocalNotifications.checkPermissions()
  if (status.display !== 'granted') status = await LocalNotifications.requestPermissions()
  return status.display === 'granted' ? 'granted' : 'denied'
}

/** Plan reminders now, and again whenever the app is left (counts change after training). */
export function startReminderUpkeep(): void {
  if (!isNativeApp) return
  rescheduleReminders()
  import('@capacitor/app').then(({ App }) => App.addListener('pause', () => void rescheduleReminders()))
}
