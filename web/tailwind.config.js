/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        dark: {
          900: '#101116',
          800: '#1b1c23',
          700: '#272931',
          600: '#383b47',
          500: '#535563'
        },
        accent: {
          DEFAULT: '#ff465d',
          hover: '#e33350'
        }
      }
    },
  },
  plugins: [],
}
