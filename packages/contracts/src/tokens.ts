import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { z } from 'zod';

const tokenScopeSchema = z.enum(['repo:read', 'repo:write', 'admin']);

const tokenRepoGrantSchema = z.object({
  tokenId: z.string(),
  repositoryId: z.string(),
  owner: z.string(),
  name: z.string(),
  fullName: z.string(),
  scope: tokenScopeSchema,
});

const tokenMetadataSchema = z.object({
  tokenId: z.string(),
  name: z.string(),
  expiresAt: z.number(),
  lastUsedAt: z.number().nullable(),
  createdAt: z.number(),
  scopes: z.array(tokenScopeSchema),
  tokenPrefix: z.string().nullable().optional(),
  repoGrants: z.array(tokenRepoGrantSchema).optional(),
});

/**
What creating a token answers. `token` is the secret, shown exactly once.
*/
const createdTokenSchema = z.object({
  tokenId: z.string(),
  token: z.string(),
  name: z.string(),
  expiresAt: z.number(),
  scopes: z.array(tokenScopeSchema),
  prefix: z.string().optional(),
});

/**
What rotating a token answers: a fresh secret for the same token identity.
*/
const rotatedTokenSchema = z.object({
  token: z.string(),
  expiresAt: z.number(),
  prefix: z.string(),
});

const tokenIdParams = z.object({ tokenId: z.uuid() });

// `scopes` and `repoGrants` are validated by the token service (an unknown scope is a 400 naming the allowed set),
// so the wire schema only fixes their shape, not the allowed values.
const createTokenBody = z.object({
  name: z.string().min(1),
  expiresInDays: z.number().optional(),
  scopes: z.array(z.string()).optional(),
  repoGrants: z.array(z.object({ owner: z.string(), name: z.string(), scope: z.string() })).optional(),
});

const tokensContract = defineContract({
  listTokens: defineEndpoint({
    method: 'GET',
    path: '/user/tokens',
    summary: 'List the account personal access tokens',
    tags: ['tokens'],
    auth: 'access',
    response: z.object({ tokens: z.array(tokenMetadataSchema) }),
  }),
  createToken: defineEndpoint({
    method: 'POST',
    path: '/user/tokens',
    summary: 'Create a personal access token',
    tags: ['tokens'],
    auth: 'access',
    body: createTokenBody,
    status: 201,
    response: createdTokenSchema,
  }),
  rotateToken: defineEndpoint({
    method: 'POST',
    path: '/user/tokens/:tokenId/rotate',
    summary: 'Rotate a personal access token',
    description:
      'Mints a fresh secret for the same token (name, scopes and repository grants are kept); the old secret stops working immediately.',
    tags: ['tokens'],
    auth: 'access',
    params: tokenIdParams,
    status: 201,
    response: rotatedTokenSchema,
    errors: { 404: 'No such token' },
  }),
  revokeToken: defineEndpoint({
    method: 'DELETE',
    path: '/user/tokens/:tokenId',
    summary: 'Revoke a personal access token',
    tags: ['tokens'],
    auth: 'access',
    params: tokenIdParams,
    response: z.object({ ok: z.boolean() }),
    errors: { 404: 'No such token' },
  }),
});

type TokenScope = z.infer<typeof tokenScopeSchema>;
type TokenMetadata = z.infer<typeof tokenMetadataSchema>;
type CreatedToken = z.infer<typeof createdTokenSchema>;
type RotatedToken = z.infer<typeof rotatedTokenSchema>;

export { createdTokenSchema, rotatedTokenSchema, tokenMetadataSchema, tokenRepoGrantSchema, tokenScopeSchema, tokensContract };
export type { CreatedToken, RotatedToken, TokenMetadata, TokenScope };
