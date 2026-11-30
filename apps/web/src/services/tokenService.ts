import { createContractClient } from '@rexezuge/web';
import { tokensContract } from '@edge-git/contracts';
import type { CreatedToken, RepoGrantInput, RotatedToken, TokenMetadata, TokenScope } from '../types';

// The calls are typed from the shared contract (`@edge-git/contracts`), the same object the worker registers and
// validates against, so a field renamed on one side fails to compile on the other.
const tokensApi = createContractClient(tokensContract, { fetchFn: (input, init) => fetch(input, init) });

export async function listTokens(): Promise<TokenMetadata[]> {
  const data = await tokensApi.listTokens({});
  return data.tokens;
}

export function createToken(
  name: string,
  scopes?: TokenScope[],
  expiresInDays?: number,
  repoGrants?: RepoGrantInput[],
): Promise<CreatedToken> {
  return tokensApi.createToken({ body: { name, scopes, expiresInDays, repoGrants } });
}

export function rotateToken(tokenId: string): Promise<RotatedToken> {
  return tokensApi.rotateToken({ params: { tokenId } });
}

export async function revokeToken(tokenId: string): Promise<void> {
  await tokensApi.revokeToken({ params: { tokenId } });
}
