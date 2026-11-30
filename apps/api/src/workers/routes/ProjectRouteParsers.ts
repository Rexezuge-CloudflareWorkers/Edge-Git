import type { EdgeGitApp } from '../AppTypes';
import { parsePositiveInt } from '@edge-git/shared/validation';

type ProjectApp = EdgeGitApp;

function parseProjectNumber(raw: string | undefined): number | null {
  return parsePositiveInt(raw ?? null);
}

export { parseProjectNumber };
export type { ProjectApp };
