# Authentication Architecture

**Status:** Accepted
**Decision date:** 2026-11-30

## Decision

CAFE OS uses **Supabase Auth as its authentication provider** and **Supabase Postgres as its application database**. Cloudflare Workers hosts the application.

Application routes and UI code must call the provider-neutral application boundary at `src/lib/auth/service.ts`, not the Supabase Auth SDK directly. The current implementation of that boundary delegates to Supabase Auth.

This keeps the provider choice replaceable without making the application responsible for implementing password storage, credential verification, OAuth protocol handling, session issuance, token rotation, or account recovery.

## Responsibilities

- **Cloudflare Workers:** application hosting and server-side execution.
- **Supabase Auth:** account creation, sign-in, OAuth, recovery, session lifecycle, and access tokens.
- **Supabase Postgres:** tenant, branch, membership, operational, and reporting data.
- **CAFE OS application:** tenant membership, role and module permissions, onboarding, and business authorization.
- **Server integration layer:** verify bearer tokens on protected server functions. Never trust a user ID, role, or tenant ID supplied by the browser without server-side authorization.

## Security requirements

1. Use the Supabase publishable key in browser code. Never expose a Supabase secret or service-role key to the browser.
2. Treat authenticated identity and tenant authorization as separate checks. A valid login does not grant access to every cafe.
3. Enforce tenant isolation in database policies and/or trusted server-side query paths. Do not rely only on hidden UI controls.
4. Never use user-editable user metadata as the source of authorization roles or tenant membership.
5. Keep protected server functions behind token verification and validate membership/permissions for each operation.
6. Keep secrets in deployment environment configuration, not source control.
7. Configure and test OAuth redirect URLs and provider credentials in the Supabase project before enabling Google sign-in in production.

## Provider replacement path

If CAFE OS later moves away from Supabase Auth:

1. Implement a new adapter behind `src/lib/auth/service.ts`.
2. Preserve the application-facing method contract or update it in one place.
3. Update server token verification and bearer-token attachment together.
4. Plan user identity mapping and session migration explicitly; do not assume provider user IDs are interchangeable.
5. Add integration tests for sign-in, sign-out, recovery, token refresh, protected routes, and tenant isolation before switching providers.

## Scope and non-goals

This decision does not authorize production deployment, database schema changes, credential rotation, or changes to Supabase Dashboard settings. Those require separate verification and approval. Google OAuth may still fail until the provider is configured in the Supabase project.
