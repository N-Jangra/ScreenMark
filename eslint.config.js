"use strict";

// Lint pass whose only job is to catch undefined names (the "X is not defined" ReferenceErrors that otherwise
// only surface at runtime in the app log). Frontend files are plain browser scripts that share state through
// window.*, so any bare identifier must be a browser/ES builtin, a Capacitor global, or declared in the file.
const globals = require("globals");

module.exports = [
  {
    files: ["frontend/**/*.js"],
    ignores: ["frontend/lucide.min.js", "frontend/**/*.min.js"],
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "script",
      globals: {
        ...globals.browser,
        ...globals.serviceworker,
        Capacitor: "readonly",
        APP_CONFIG: "readonly",
        lucide: "readonly",
      },
    },
    linterOptions: { reportUnusedDisableDirectives: false },
    rules: { "no-undef": "error" },
  },
  {
    // Guarded `typeof module !== "undefined"` export so the node tests can require this file.
    files: ["frontend/components/art-pipeline.js"],
    languageOptions: { globals: { module: "readonly" } },
  },
];
