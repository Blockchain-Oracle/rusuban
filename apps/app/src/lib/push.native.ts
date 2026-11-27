import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import { type Agent, api } from './api';

/**
 * Expo push on iOS/Android. The token goes to the agent; a tap on a notification
 * opens the exact screen from `data.url` (an approval, a job).
 */

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowBanner: true,
    shouldShowList: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

export type PushState = 'granted' | 'denied' | 'undetermined' | 'unsupported';

export async function pushState(): Promise<PushState> {
  if (!Device.isDevice) return 'unsupported';
  const { status } = await Notifications.getPermissionsAsync();
  return status as PushState;
}

/** Asks (from a tap, never on launch) and registers this device's token with the agent. */
export async function enablePush(agent: Agent): Promise<PushState> {
  if (!Device.isDevice) return 'unsupported';
  if (Platform.OS === 'android') {
    await Notifications.setNotificationChannelAsync('default', {
      name: 'Rusuban',
      importance: Notifications.AndroidImportance.HIGH,
    });
  }
  let { status } = await Notifications.getPermissionsAsync();
  if (status !== 'granted') status = (await Notifications.requestPermissionsAsync()).status;
  if (status !== 'granted') return status as PushState;
  const projectId = Constants.expoConfig?.extra?.eas?.projectId as string | undefined;
  const { data: token } = await Notifications.getExpoPushTokenAsync(
    projectId ? { projectId } : undefined,
  );
  await api(agent, '/api/push/tokens', { body: { kind: 'expo', token } });
  return 'granted';
}

/** A note about an item can be answered from the notification: Reply (typed) or Done. */
void Notifications.setNotificationCategoryAsync('note', [
  {
    identifier: 'reply',
    buttonTitle: 'Reply',
    textInput: { submitButtonTitle: 'Send', placeholder: 'Tell Rusuban what to do' },
    options: { opensAppToForeground: true },
  },
  { identifier: 'done', buttonTitle: 'Done', options: { opensAppToForeground: false } },
]).catch(() => undefined);

const ITEM_ID = /^[a-z]+:[\w.:@-]{1,200}$/;

/**
 * Opens the screen a notification points at (including the one that launched the app), and
 * carries out a note's Reply or Done: a reply goes into the agent's thread with the item attached,
 * Done marks the item done.
 */
export function routePushTaps(agent: Agent | null): () => void {
  const seen = new Set<string>();
  const open = (r: Notifications.NotificationResponse | null) => {
    if (!r) return;
    const key = `${r.notification.request.identifier}:${r.actionIdentifier}`;
    if (seen.has(key)) return;
    seen.add(key);
    const data = r.notification.request.content.data ?? {};
    const itemId =
      typeof data.itemId === 'string' && ITEM_ID.test(data.itemId) ? data.itemId : null;
    if (agent && itemId && r.actionIdentifier === 'done') {
      void api(agent, `/api/items/${encodeURIComponent(itemId)}/done`, {
        method: 'POST',
        body: {},
      });
      return;
    }
    if (agent && itemId && r.actionIdentifier === 'reply' && r.userText?.trim()) {
      void fetch(`${agent.url}/api/chat`, {
        method: 'POST',
        headers: { authorization: `Bearer ${agent.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ conversationId: 'agent', text: r.userText.trim(), itemId }),
      })
        .then((res) => res.body?.cancel())
        .catch(() => undefined);
      router.push('/');
      return;
    }
    const url = data.url;
    if (typeof url === 'string' && url.startsWith('/')) router.push(url as never);
  };
  open(Notifications.getLastNotificationResponse());
  const sub = Notifications.addNotificationResponseReceivedListener(open);
  return () => sub.remove();
}
