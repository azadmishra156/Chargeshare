/** Design tokens. Screens and components use these instead of literal values. */

export const colors = {
  background: '#F6F8FA',
  surface: '#FFFFFF',

  text: '#142033',
  textSecondary: '#55637A',
  textOnPrimary: '#FFFFFF',

  primary: '#08785C',
  primaryPressed: '#065F49',
  primarySoft: '#E6F5EF',

  border: '#D5DCE4',
  /** Outline of inputs: at least 3:1 against the surface. */
  borderStrong: '#8290A3',

  danger: '#B42318',
  dangerSoft: '#FDECEA',
} as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24 } as const;

export const radius = { md: 12, lg: 16, xl: 24 } as const;

export const typography = {
  display: { fontSize: 32, lineHeight: 40, fontWeight: '800' },
  title: { fontSize: 24, lineHeight: 32, fontWeight: '700' },
  subtitle: { fontSize: 18, lineHeight: 26, fontWeight: '700' },
  body: { fontSize: 16, lineHeight: 24, fontWeight: '400' },
  button: { fontSize: 16, lineHeight: 24, fontWeight: '700' },
  label: { fontSize: 14, lineHeight: 20, fontWeight: '600' },
  caption: { fontSize: 13, lineHeight: 18, fontWeight: '400' },
} as const;

export const layout = {
  /** Keeps forms readable on tablets. */
  maxContentWidth: 480,
  /** Smallest comfortable touch target. */
  minTouchTarget: 48,
  controlHeight: 52,
} as const;
