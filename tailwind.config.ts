import type { Config } from 'tailwindcss';
const config: Config = {
  content: ['./src/**/*.{ts,tsx}'],
  theme: { extend: { colors: {
    navy: '#14243A', brand: '#2563EB', emerald2: '#10B981',
    bg: '#F5F7FA', surface: '#FFFFFF', ink: '#172033', muted: '#64748B',
  }, fontFamily: { sans: ['"IBM Plex Sans Arabic"','Inter','system-ui','sans-serif'] } } },
  plugins: [],
};
export default config;
