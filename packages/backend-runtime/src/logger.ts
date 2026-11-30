/**
 * The namespaced logger: the kit's (`@rexezuge/runtime`).
 *
 * Re-exported so `@edge-git/backend-runtime/logger` stays the one import path the background and API workers reach
 * for. The kit's default sink redacts by key (`authorization`, `cookie`, `token`, `secret`, ...) and by value
 * (bearer headers, JWTs, key ids), including inside an `Error`'s message and stack, so a call site cannot forget to
 * sanitize: this repo's surfaces carry webhook signing secrets, personal-access tokens and bearer headers.
 */
export { createLogger, isLogLevel, resolveLogLevel, setLogLevel } from '@rexezuge/runtime';
export type { LogLevel, LogSink, Logger } from '@rexezuge/runtime';
