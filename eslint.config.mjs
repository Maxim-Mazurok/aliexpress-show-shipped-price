import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  eslint.configs.recommended,
  tseslint.configs.strictTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: true,
        tsconfigRootDir: ".",
      },
    },
  },
  tseslint.configs.stylisticTypeChecked,
  {
    files: ["test/**/*.mjs"],
    extends: [tseslint.configs.disableTypeChecked],
    languageOptions: {
      globals: { AbortController: "readonly", URL: "readonly" },
    },
  },
  {
    ignores: ["index.js", "eslint.config.mjs"],
  }
);
