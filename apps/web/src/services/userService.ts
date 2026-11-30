import { buildQuery, createApiClient, createContractClient } from '@rexezuge/web';
import { userContract } from '@edge-git/contracts';
import type { ApiClient } from '@rexezuge/web';
import type { CurrentUser } from '../types';
import { apiPatch } from '../lib/api';

const kitClient: ApiClient = createApiClient((input, init) => fetch(input, init));

// Deduplicates concurrent reads (e.g. StrictMode double-effects) so the
// owner/repo page issues a single `GET /user/me`. Keyed by URL and cleared on
// settle, so a later explicit reload (e.g. after a username rename) refetches.
const inflightReads = new Map<string, Promise<unknown>>();

/**
The client the kit's `useCurrentUser` reads `/user/me` through.

Its rejections are `ServiceError`s, so the shell can tell a 401/403 from a 5xx.
`get` shares one in-flight request per URL, because the kit hook re-issues on
the StrictMode remount and the profile call sits in front of every view.
*/
export const currentUserClient: ApiClient = {
  ...kitClient,
  get: async <T>(path: string, params?: Parameters<ApiClient['get']>[1]): Promise<T> => {
    const key = `${path}${params === undefined ? '' : buildQuery(params)}`;
    let inflight = inflightReads.get(key);
    if (!inflight) {
      inflight = kitClient.get<T>(path, params).finally(() => inflightReads.delete(key));
      inflightReads.set(key, inflight);
    }
    return inflight as Promise<T>;
  },
};

// `GET /user/me` is a shared contract (`@edge-git/contracts`); the typed call rides the same transport (and the same
// in-flight dedupe) as the kit hook above.
const userApi = createContractClient(userContract, { apiClient: currentUserClient });

export async function loadCurrentUser(): Promise<CurrentUser> {
  return userApi.getCurrentUser({});
}

export async function renameCurrentUsername(username: string): Promise<CurrentUser> {
  return apiPatch<CurrentUser>('/user/me/username', { username });
}
