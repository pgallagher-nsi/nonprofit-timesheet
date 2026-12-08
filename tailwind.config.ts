import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#eef3fa",
          100: "#d6e2f3",
          600: "#2c5a9a",
          700: "#234a82",
          800: "#1a3a6b",
        },
      },
    },
  },
  plugins: [],
};
export default config;
