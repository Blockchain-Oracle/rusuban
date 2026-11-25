// Tokens from the ChronoTask family (packages/brand, context/build-research/07-design-direction.md).
// Colours are CSS variables so light/dark switch without doubling every class.
const v = (name) => `rgb(var(--${name}) / <alpha-value>)`;

/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: 'class',
  content: ['./src/**/*.{ts,tsx}'],
  presets: [require('nativewind/preset')],
  theme: {
    extend: {
      colors: {
        canvas: v('canvas'),
        page: v('page'),
        surface: v('surface'),
        'tab-card': v('tab-card'),
        ink: v('ink'),
        muted: v('muted'),
        line: v('line'),
        primary: v('primary'),
        'primary-ink': v('primary-ink'),
        cyan: v('cyan'),
        orange: v('orange'),
        'orange-end': v('orange-end'),
        note: v('note'),
        danger: v('danger'),
        success: v('success'),
        night: v('night'),
      },
      fontFamily: {
        sans: ['Figtree_400Regular'],
        'sans-medium': ['Figtree_500Medium'],
        'sans-semibold': ['Figtree_600SemiBold'],
      },
      borderRadius: { card: '20px', panel: '28px', tile: '14px' },
    },
  },
  plugins: [],
};
