/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#FFF5EC",
          100: "#FFE8D4",
          200: "#FFD0A8",
          300: "#FFB270",
          400: "#FB923C",
          500: "#F97316",
          600: "#EA580C",
          700: "#C2410C",
        },
        cream: {
          DEFAULT: "#FFFBF7",
          100: "#FFF6EC",
          200: "#F7EDE0",
        },
        ink: {
          DEFAULT: "#25211F",
          900: "#25211F",
          800: "#342E2B",
          700: "#4A423E",
          600: "#635953",
          500: "#7E736C",
          400: "#9E938C",
          300: "#C9BFB7",
          200: "#E6DDD4",
          100: "#F3ECE4",
          50: "#FAF5EF",
        },
        magic: {
          DEFAULT: "#F5C46A",
          soft: "#FEF6E4",
          border: "#EED08E",
          dark: "#9A6B1A",
        },
      },
      fontFamily: {
        sans: [
          "Inter",
          "system-ui",
          "-apple-system",
          "BlinkMacSystemFont",
          "Segoe UI",
          "Roboto",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
