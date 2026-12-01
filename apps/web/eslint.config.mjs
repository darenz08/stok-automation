import nextPlugin from "@next/eslint-plugin-next";
import tsParser from "@typescript-eslint/parser";

export default [{
  files: ["src/**/*.{ts,tsx}"],
  languageOptions: { parser: tsParser },
  plugins: { "@next/next": nextPlugin },
  rules: { ...nextPlugin.configs.recommended.rules, ...nextPlugin.configs["core-web-vitals"].rules },
}];
