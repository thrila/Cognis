/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: ['class', '[data-theme="dark"]'],
  theme: {
    extend: {
      colors: {
        bg: 'var(--bg)',
        surface: 'var(--surface)',
        'surface-2': 'var(--surface-2)',
        border: 'var(--border)',
        text: 'var(--text)',
        muted: 'var(--text-2)',
        accent: 'var(--accent)',
        'accent-strong': 'var(--accent-strong)',
        'accent-ink': 'var(--accent-ink)',
        'accent-soft': 'var(--accent-soft)',
        'accent-text': 'var(--accent-text)',
        gain: 'var(--gain)',
        loss: 'var(--loss)',
        warn: 'var(--warn)',
        shock: {
          drain: 'var(--shock-drain)',
          wick: 'var(--shock-wick)',
          rug: 'var(--shock-rug)',
          volume: 'var(--shock-volume)',
          stale: 'var(--shock-stale)',
        },
      },
      fontFamily: {
        sans: ['var(--font-sans)'],
        mono: ['var(--font-mono)'],
      },
      fontSize: {
        display: ['clamp(2.75rem, 6vw, 3.5rem)', { lineHeight: '1.07', letterSpacing: '-0.035em' }],
        title: ['2rem', { lineHeight: '1.19', letterSpacing: '-0.025em' }],
        headline: ['1.25rem', { lineHeight: '1.3', letterSpacing: '-0.015em' }],
        label: ['0.75rem', { lineHeight: '1rem', letterSpacing: '0.01em' }],
        caption: ['0.6875rem', { lineHeight: '0.875rem' }],
      },
      borderRadius: {
        input: '6px',
        card: '10px',
        toolbar: '14px',
      },
      spacing: {
        18: '4.5rem',
        22: '5.5rem',
        30: '7.5rem',
      },
      maxWidth: {
        page: '1120px',
      },
      transitionTimingFunction: {
        out: 'cubic-bezier(0.16, 1, 0.3, 1)',
      },
      boxShadow: {
        glass: '0 8px 32px rgb(0 0 0 / 0.22)',
      },
    },
  },
  plugins: [],
};
