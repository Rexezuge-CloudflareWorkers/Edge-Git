import reactHooks from 'eslint-plugin-react-hooks';
import { defineRepoLintConfig } from '@rexezuge/tooling/eslint';

/**
 * The family's converged lint configuration.
 *
 * The scope, the layer boundaries (including the `apps/api` ban on `git-service` and on DAOs, type-only imports
 * allowed) and the strict rules (no `console`, no `jose`, no `hono` outside the http layer) all come from
 * `.rexezuge.jsonc`, so nothing about the repo layout is restated here.
 */
export default [
  ...defineRepoLintConfig({
    tsconfigRootDir: import.meta.dirname,
  }),

  /**
   * Test doubles. The preset lints `test/**` with a narrow Vitest override; these are the rules whose findings in this
   * suite are about the shape of an in-memory fake, not about the code under test:
   *
   * - the fake D1 doubles read `params: unknown[]` and untyped rows positionally and stringify what they find, which is
   *   the point of a double (`restrict-template-expressions`, `no-base-to-string`);
   * - test builders keep an optional trailing parameter (overrides, seed state) for the next case even when every current
   *   caller omits it (`no-unnecessary-parameters`, `prefer-default-parameters`);
   * - the doubles parse fixed, tiny SQL / FTS strings with regexes (`super-linear-regex`);
   * - `.sort()` on a local array under assertion (`no-misleading-array-reverse`).
   *
   * Everything else in the preset still applies to tests.
   */
  {
    files: ['test/**/*.{ts,tsx}'],
    rules: {
      '@typescript-eslint/restrict-template-expressions': 'off',
      '@typescript-eslint/no-base-to-string': 'off',
      'unicorn/no-unnecessary-parameters': 'off',
      'unicorn/prefer-default-parameters': 'off',
      'sonarjs/super-linear-regex': 'off',
      'sonarjs/no-misleading-array-reverse': 'off',
    },
  },

  /**
   * The kit deliberately leaves `react-hooks` to the consumer: it is the one plugin whose rules are about a
   * framework rather than about code quality.
   */
  {
    files: ['apps/web/**/*.{ts,tsx}'],
    plugins: { 'react-hooks': reactHooks },
    rules: reactHooks.configs['recommended-latest'].rules,
  },
];
