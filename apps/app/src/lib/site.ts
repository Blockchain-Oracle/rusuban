import Constants from 'expo-constants';
import * as Linking from 'expo-linking';
import { Platform } from 'react-native';

/** The Rusuban site (landing, docs, setup), from app.json `extra.siteUrl`. */
export const SITE_URL = (Constants.expoConfig?.extra?.siteUrl as string | undefined) ?? '';

/** Opens a page of the site: a new tab on the web, the browser on a phone. */
export function openSite(path = '/docs'): void {
  if (!SITE_URL) return;
  const url = `${SITE_URL}${path}`;
  if (Platform.OS === 'web') window.open(url, '_blank', 'noopener');
  else void Linking.openURL(url);
}
