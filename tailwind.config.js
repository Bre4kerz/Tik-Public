/** @type {import('tailwindcss').Config} */
const token = name => `rgb(var(--c-${name}) / <alpha-value>)`;

export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      // Colores semánticos (mismo sistema que DS); los valores por tema viven en src/index.css.
      colors: {
        bg: token('bg'),
        surface: token('surface'),
        raised: token('raised'),
        line: token('line'),
        fg: token('fg'),
        muted: token('muted'),
        accent: token('accent'),
        'on-accent': token('on-accent'),
        'on-danger': token('on-danger'),
        'line-strong': token('line-strong'),
        scrim: 'rgb(var(--c-shadow) / 0.55)',
        ok: token('ok'),
        warn: token('warn'),
        danger: token('danger'),
        // Propios de Tik: estados y prioridades que DS no tiene.
        teal: token('teal'),
        violet: token('violet'),
        orange: token('orange'),
        'chart-created': token('chart-created'),
        'chart-closed': token('chart-closed'),
      },
      fontFamily: {
        sans: ['"IBM Plex Sans"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'monospace'],
      },
      borderRadius: {
        control: '6px',
        panel: '10px',
      },
      boxShadow: {
        overlay: '0 12px 32px rgb(var(--c-shadow) / 0.28)',
        panel: 'inset 0 1px 0 rgb(var(--c-highlight) / 0.05), 0 1px 2px rgb(var(--c-shadow) / 0.18), 0 8px 24px -14px rgb(var(--c-shadow) / 0.45)',
      },
    },
  },
  plugins: [],
};
