import { router } from 'expo-router';

/**
 * Into the app once this device is paired (a trial started, a sign-in, a code). Home already sits
 * under the stack (it's the anchor), so go back down to it: replacing would put a second Home,
 * with a second live chat, on top of the first.
 */
export function goHome(): void {
  router.dismissTo('/');
}
