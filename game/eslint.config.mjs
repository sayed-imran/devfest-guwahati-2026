// Rules are listed by hand so linting needs no packages beyond ESLint itself.
const rules = {
  "no-undef": "error",
  "no-unused-vars": "error",
  "no-unreachable": "error",
  "no-dupe-keys": "error",
  "no-const-assign": "error",
  "prefer-const": "error",
  "no-var": "error",
  eqeqeq: "error",
};
const globals = (...names) => Object.fromEntries(names.map((n) => [n, "readonly"]));

export default [
  {
    files: ["server.js", "test/**/*.js"],
    languageOptions: {
      sourceType: "commonjs",
      globals: globals("__dirname", "process", "console", "Buffer", "URL", "setTimeout", "clearTimeout", "fetch"),
    },
    rules,
  },
  {
    files: ["public/**/*.js"],
    languageOptions: {
      sourceType: "script",
      globals: globals("document", "window", "addEventListener", "matchMedia", "localStorage",
        "fetch", "requestAnimationFrame", "setInterval", "performance"),
    },
    rules,
  },
];
