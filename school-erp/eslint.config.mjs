import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    /*
      `useTransition` comes from `@/hooks/use-transition`, never from React.

      React's own re-throws a transition's error into the nearest error
      boundary, so a server action that never got an answer — Wi-Fi gone, the
      idle sign-out, a tab older than the last deploy — replaced the whole page
      with "Something went wrong", even on a screen nobody was touching
      (2026-12-03). The wrapper keeps the page and says what happened instead.
      Every call site was moved at once; this keeps the next one from slipping
      back.
    */
    files: ["src/**/*.{ts,tsx}"],
    ignores: ["src/hooks/use-transition.ts"],
    rules: {
      // A selector rather than `no-restricted-imports`, whose `importNames` also
      // refuses every `import * as React from 'react'` — all of `components/ui`.
      "no-restricted-syntax": [
        "error",
        {
          selector:
            "ImportDeclaration[source.value='react'] > ImportSpecifier[imported.name='useTransition']",
          message:
            "Import useTransition from '@/hooks/use-transition' — React's own turns a dropped connection into a full-page error.",
        },
      ],
      "no-restricted-properties": [
        "error",
        {
          object: "React",
          property: "useTransition",
          message:
            "Use useTransition from '@/hooks/use-transition' — React's own turns a dropped connection into a full-page error.",
        },
      ],
    },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",

    /*
      The Flutter apps' own build output.

      `npm run lint` is a bare `eslint`, so it walks the whole working tree —
      and `mobile/` and `schoolradar_app/` are Flutter projects whose builds
      emit JavaScript: `build/web/main.dart.js` is a single compiled file that
      alone reports over four thousand errors, and the bundled `canvaskit.js`
      and `otpelf.js` add more. On a machine that has built the app, 8,184 of
      the 8,718 errors `eslint` reported came from four generated files nobody
      wrote and nobody can fix, which is a report with no signal left in it.

      Both are gitignored by their own `.gitignore` (`/build/`), so this is not
      hiding anything a reviewer would otherwise see — `globalIgnores`' own
      `build/**` matches only the repository root, which is why these have to be
      named. The Dart SOURCE under `mobile/lib` is not JavaScript and was never
      linted by this config.
    */
    "mobile/build/**",
    "mobile/.dart_tool/**",
    "schoolradar_app/build/**",
    "schoolradar_app/.dart_tool/**",

    /*
      One-off scripts that never ship: `scratch/` and the `test-*.js` probes at
      the root are run by hand with `node` and imported by nothing. They were
      22 of lint's 456 errors (`require()` in CommonJS files, mostly).

      Everything else that was red on 2026-12-03 is frozen in
      `eslint-suppressions.json`, so `npm run lint` passes and a NEW violation
      still fails. Fixing one shrinks the debt: run
      `npx eslint --prune-suppressions` to take it off the list.
    */
    "scratch/**",
    "test-*.js",
  ]),
]);

export default eslintConfig;
