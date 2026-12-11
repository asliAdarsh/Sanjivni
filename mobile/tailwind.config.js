/** @type {import('tailwindcss').Config} */
module.exports = {
  darkMode: "class",
  content: ["./app/**/*.{ts,tsx}", "./src/**/*.{ts,tsx}"],
  presets: [require("nativewind/preset")],
  theme: {
    extend: {
      colors: {
        paper: "#FFFFFF",
        ash: "#F8FAFC",
        line: "#E4E4E7",
        ink: "#18181B",
        muted: "#52525B",
        obsidian: "#09090B",
        charcoal: "#18181B",
        graphite: "#27272A",
        smoke: "#3F3F46",
        chalk: "#F4F4F5",
        crimson: "#DC2626",
        amber: "#D97706",
        emerald: "#059669",
      },
      borderWidth: {
        hairline: "1px",
      },
      borderRadius: {
        card: "16px",
        pill: "999px",
      },
    },
  },
  plugins: [],
};
