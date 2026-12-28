/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      fontFamily: {
        display: ['"Fredoka Variable"', 'Fredoka', 'Trebuchet MS', 'sans-serif'],
        sans: ['"Nunito Variable"', 'Nunito', 'Segoe UI', 'sans-serif'],
      },
      screens: {
        xs: '420px',
        game: '1120px',
      },
    },
  },
  plugins: [],
};
