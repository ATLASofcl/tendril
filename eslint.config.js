import js from "@eslint/js";
import tseslint from "typescript-eslint";

export default [
  {
    ignores: ["**/dist/**", "**/node_modules/**", "**/coverage/**"],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["packages/shared/src/**/*.ts"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              group: ["node:*"],
              message: "packages/shared must remain runtime-agnostic (no Node built-ins).",
            },
          ],
          paths: [
            "fs",
            "path",
            "crypto",
            "http",
            "https",
            "url",
            "os",
            "pg",
            "express",
            "react",
            "react-dom",
          ],
        },
      ],
    },
  },
];
