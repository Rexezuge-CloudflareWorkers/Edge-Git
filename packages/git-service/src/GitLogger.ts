// Layer 2 logger contract for git-service.
//
// git-service cannot depend on request-scoped DI (backend-runtime ServiceContext), so each module takes an optional
// logger and defaults to one of these. They are the kit's `createLogger` (leveled by LOG_LEVEL, redacting), named for
// the module family, instead of a hand-rolled `console` wrapper per file.

import { createLogger } from '@rexezuge/runtime';

interface GitLogger {
  warn(...args: unknown[]): void;
  info(...args: unknown[]): void;
  error(...args: unknown[]): void;
}

const consoleGitLogger: GitLogger = createLogger('GitService');

const mergeGitLogger: GitLogger = createLogger('MergeService');

const writeGitLogger: GitLogger = createLogger('WriteService');

const nullGitLogger: GitLogger = {
  warn: (..._args: unknown[]): void => {},
  info: (..._args: unknown[]): void => {},
  error: (..._args: unknown[]): void => {},
};

export { consoleGitLogger, mergeGitLogger, nullGitLogger, writeGitLogger };
export type { GitLogger };
