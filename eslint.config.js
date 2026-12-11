// ESLint (flat config) for the website scripts (js/, sw.js) and the backend (backend/). Run: npm run lint
const js = require("@eslint/js");
const globals = require("globals");

const rules = {
  // "catch {}" is used on purpose where a failure needs no handling (optional storage, best-effort cleanup)
  "no-empty": ["error", { allowEmptyCatch: true }],
  // { id, saved, ...rest } is used to leave fields out of an object
  "no-unused-vars": ["error", { ignoreRestSiblings: true }],
  // input sanitizing removes control characters on purpose (/[\u0000-\u001f\u007f]/)
  "no-control-regex": "off"
};

module.exports = [
  { ignores: ["**/node_modules/**", "backend/data/**", "desktop/**", "extension/**", "mobile/**", "legacy/**", "tests/**", "certification-evidence/**"] },
  js.configs.recommended,
  {
    files: ["backend/**/*.js"],
    languageOptions: { ecmaVersion: 2023, sourceType: "commonjs", globals: { ...globals.node } },
    rules
  },
  {
    files: ["js/**/*.js"],
    languageOptions: {
      ecmaVersion: 2023, sourceType: "script",
      globals: {
        ...globals.browser,
        // window.CloudDesk (js/app.js) and window.CloudXConsent (js/consent.js) are used by several page scripts
        CloudDesk: "readonly", CloudXConsent: "readonly"
      }
    },
    rules
  },
  {
    // classic page scripts share one global scope: these are declared in js/app.js and only read here
    files: ["js/**/*.js"],
    ignores: ["js/app.js"],
    languageOptions: { globals: { API_URL: "readonly", authStore: "readonly", cameraStream: "readonly", micStream: "readonly", screenStream: "readonly" } }
  },
  {
    files: ["sw.js"],
    languageOptions: { ecmaVersion: 2023, sourceType: "script", globals: { ...globals.serviceworker } },
    rules
  }
];
