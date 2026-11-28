import { openURL } from 'expo-linking';
import { Platform } from 'react-native';

/**
 * Opens a file the agent serves as an attachment (a signed link). On the web a link click saves
 * it and the page stays: a window.open after an await counts as a pop-up and is often blocked.
 * On a phone the system opens it.
 */
export async function openDownload(url: string): Promise<void> {
  if (Platform.OS !== 'web') {
    await openURL(url);
    return;
  }
  const a = document.createElement('a');
  a.href = url;
  a.rel = 'noopener';
  document.body.appendChild(a);
  a.click();
  a.remove();
}
