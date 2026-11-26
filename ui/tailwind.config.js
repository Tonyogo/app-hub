/** @type {import('tailwindcss').Config} */
export default {
  darkMode: ['variant', '&:where(.dark, .dark *, [data-theme="dark"], [data-theme="dark"] *)'],
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        sans: [
          '"Inter Variable"',
          'Inter',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          '"PingFang SC"',
          '"Hiragino Sans GB"',
          '"Microsoft YaHei"',
          'sans-serif',
        ],
        mono: [
          '"JetBrains Mono Variable"',
          '"JetBrains Mono"',
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          'monospace',
        ],
      },
      boxShadow: {
        '2xs': '0 1px 2px 0 rgba(9, 9, 11, 0.03)',
        xs: '0 1px 2px 0 rgba(9, 9, 11, 0.05)',
      },
    },
  },
  plugins: [],
};
