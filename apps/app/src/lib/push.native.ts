import Constants from 'expo-constants';
import * as Device from 'expo-device';
import * as Notifications from 'expo-notifications';
import { router } from 'expo-router';
import { Platform } from 'react-native';
import { type Agent, api, normaliseAgentUrl } from './api';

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
  // Foreground, so the app (even when it was closed) is running to mark it done.
  { identifier: 'done', buttonTitle: 'Done', options: { opensAppToForeground: true } },
]).catch(() => undefined);

/**
 * A card waiting for your OK: Approve (only on an unlocked phone) and Deny. A card that is
 * approved only after reading it (a call, money, a delete) offers Deny alone; tapping it opens it.
 */
void Notifications.setNotificationCategoryAsync('card', [
  {
    identifier: 'approve',
    buttonTitle: 'Approve',
    options: { opensAppToForeground: true, isAuthenticationRequired: true },
  },
  {
    identifier: 'deny',
    buttonTitle: 'Deny',
    options: { opensAppToForeground: true, isDestructive: true },
  },
]).catch(() => undefined);
void Notifications.setNotificationCategoryAsync('card_floor', [
  {
    identifier: 'deny',
    buttonTitle: 'Deny',
    options: { opensAppToForeground: true, isDestructive: true },
  },
]).catch(() => undefined);

const ITEM_ID = /^[a-z]+:[\w.:@-]{1,200}$/;
const CARD_ID = /^[\w-]{6,80}$/;

/** Responses already handled in this app run (kept across agent switches). */
const seen = new Set<string>();

/** The agent's full address (a Cloud workspace is a path on the hub's host: /w/<id>). */
const addressOf = (url: unknown) => (typeof url === 'string' ? normaliseAgentUrl(url) : null);

/**
 * Opens the screen a notification points at (including the one that launched the app), and
 * carries out a note's Reply or Done: a reply goes into the agent's thread with the item attached,
 * Done marks the item done. Waits for the session (a cold start loads it first).
 */
export function routePushTaps(agent: Agent | null): () => void {
  if (!agent) return () => undefined;
  const open = (r: Notifications.NotificationResponse | null) => {
    if (!r) return;
    const key = `${r.notification.request.identifier}:${r.actionIdentifier}`;
    if (seen.has(key)) return;
    seen.add(key);
    // Handled: a later launch or a switch to another agent never replays it.
    Notifications.clearLastNotificationResponse();
    const data = r.notification.request.content.data ?? {};
    // Reply and Done act only on the agent that sent the notification.
    const mine = addressOf(data.agent) !== null && addressOf(data.agent) === addressOf(agent.url);
    const itemId =
      mine && typeof data.itemId === 'string' && ITEM_ID.test(data.itemId) ? data.itemId : null;
    const cardId =
      mine && typeof data.approvalId === 'string' && CARD_ID.test(data.approvalId)
        ? data.approvalId
        : null;
    if (agent && cardId && (r.actionIdentifier === 'approve' || r.actionIdentifier === 'deny')) {
      // Decided from the notification; the card's page opens to show what happened.
      void api(agent, `/api/approvals/${encodeURIComponent(cardId)}/decide`, {
        method: 'POST',
        body: { decision: r.actionIdentifier === 'approve' ? 'once' : 'deny' },
      }).catch(() => undefined);
      router.push(`/approval/${cardId}` as never);
      return;
    }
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
