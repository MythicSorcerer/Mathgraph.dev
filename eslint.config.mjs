// Minimal ESLint config using the flat format (ESLint 9+).
import { dirname } from "path";
import { fileURLToPath } from "url";
import next from "eslint-config-next";

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);

const eslintConfig = [
  ...next,
  {
    rules: {
      // Warn instead of error on unused vars that start with _.
      "@typescript-eslint/no-unused-vars": [
        "warn",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
      // Forbid `any` unless explicitly annotation.
      "@typescript-eslint/no-explicit-any": "error",
      // Warn on `console.log` left in production code.
      "no-console": "warn",
    },
  },
];

export default eslintConfig;