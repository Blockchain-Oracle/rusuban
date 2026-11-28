import { useColorScheme } from 'nativewind';

/**
 * Icon colours from the theme, matching the tokens in global.css. Icons take a colour prop, not
 * a class, so a hex code written into a screen stays the same in dark mode (an ink icon on an
 * ink button disappears). Every icon gets its colour from here.
 */
const LIGHT = {
  ink: '#000000',
  muted: '#A3A3A3',
  primary: '#097BFF',
  onPrimary: '#FFFFFF',
  /** On a `bg-ink` button: the opposite of ink. */
  onInk: '#FFFFFF',
  danger: '#FF4A2A',
  orange: '#FC9C06',
} as const;

const DARK = {
  ink: '#FFFFFF',
  muted: '#8A8A8E',
  primary: '#1E79FD',
  onPrimary: '#FFFFFF',
  onInk: '#000000',
  danger: '#FF5A3D',
  orange: '#FC9C06',
} as const;

export type IconColors = { [K in keyof typeof LIGHT]: string };

export function useIcon(): IconColors {
  return useColorScheme().colorScheme === 'dark' ? DARK : LIGHT;
}
