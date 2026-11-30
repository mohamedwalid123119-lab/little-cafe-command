import { createMiddleware } from "@tanstack/react-start";

import { authService } from "./service";

/**
 * Attach the current user's access token to TanStack server-function calls.
 * The server-side Supabase middleware validates the token and derives user
 * context; never trust client-supplied identity or role fields.
 */
export const attachAuthToken = createMiddleware({ type: "function" }).client(
  async ({ next }) => {
    const { data } = await authService.getSession();
    const token = data.session?.access_token;

    return next({
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    });
  },
);
