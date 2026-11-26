/**
 * Rusuban's design tokens, shared by the app and the site: a light canvas, white cards, one blue
 * for actions, orange for money. Dark values are contrast-checked against the light ones.
 */

export const palette = {
  light: {
    canvas: '#F8F8F8',
    page: '#DDDDDD',
    surface: '#FFFFFF',
    tabCard: '#EFF3F4',
    ink: '#000000',
    inkMuted: '#A3A3A3',
    border: '#ECECEC',
    primary: '#097BFF',
    primaryAlt: '#1E79FD',
    cyan: '#1EC7FA',
    orange: '#FC9C06',
    orangeEnd: '#FDC93A',
    noteYellow: '#FFF572',
    danger: '#FF4A2A',
    success: '#2BB673',
    logoDark: '#343233',
    activityCard: '#000000',
  },
  dark: {
    canvas: '#0E0E0F',
    page: '#050505',
    surface: '#18181A',
    tabCard: '#1F2022',
    ink: '#FFFFFF',
    inkMuted: '#8A8A8E',
    border: '#2A2A2D',
    primary: '#1E79FD',
    primaryAlt: '#3D8CFF',
    cyan: '#1EC7FA',
    orange: '#FC9C06',
    orangeEnd: '#FDC93A',
    noteYellow: '#FFF572',
    danger: '#FF5A3D',
    success: '#34C77E',
    logoDark: '#E8E8E8',
    activityCard: '#000000',
  },
} as const;

/** Numbered square priority badges (8 → red … 2 → green). */
export const priorityBadge = {
  critical: '#FF4A2A',
  high: '#FC9C06',
  medium: '#F7C531',
  low: '#2BB673',
} as const;

export const radius = {
  sm: 8,
  md: 12,
  lg: 20,
  xl: 28,
  pill: 999,
} as const;

/** Final family picked in S03 by overlaying both on the board. */
export const fontCandidates = ['Figtree', 'Wix Madefor Display'] as const;
export const fontWeights = [400, 500] as const;

export type ThemeName = keyof typeof palette;
export type ColorToken = keyof (typeof palette)['light'];
