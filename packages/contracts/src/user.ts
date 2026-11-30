import { defineContract, defineEndpoint } from '@rexezuge/contracts';
import { z } from 'zod';

/**
 * The signed-in caller, as `GET /user/me` answers it. `username` is absent when the profile could not be read: the
 * caller is still signed in, and the SPA falls back to the address.
 */
const currentUserSchema = z.object({
  email: z.string(),
  username: z.string().nullable().optional(),
});

type CurrentUserResponse = z.infer<typeof currentUserSchema>;

const userContract = defineContract({
  getCurrentUser: defineEndpoint({
    method: 'GET',
    path: '/user/me',
    summary: 'Read the signed-in account',
    tags: ['user'],
    auth: 'access',
    response: currentUserSchema,
  }),
});

export { currentUserSchema, userContract };
export type { CurrentUserResponse };
