# CAFE OS

CAFE OS is a multi-tenant cafe operations platform built with React, TypeScript, TanStack Start, Supabase (PostgreSQL + Auth), and Cloudflare Workers.

## Architecture
- **Source control:** GitHub
- **Runtime and deployment:** Cloudflare Workers
- **Database and authentication:** Supabase
- **Frontend:** React + TypeScript + TanStack Start
- **Database schema:** Drizzle schema plus reviewed SQL migrations in `supabase/migrations/`

## Production URLs
- Main application: https://little-cafe-command.cafeos.workers.dev
- Platform control center: https://cafe-os-control.cafeos.workers.dev/admin

## Local development
Requirements: Bun, Git, and access to the project's Supabase and Cloudflare environments.

```sh
git clone https://github.com/mohamedwalid123119-lab/little-cafe-command.git
cd little-cafe-command
bun install
cp .env.example .env
bun run dev
```

Configure environment variables from `.env.example`. Never commit real credentials.

## Common commands
```sh
bun run dev
bun run lint
bun run test
bun run build
bun run deploy
bun run build:control
bun run deploy:control
```

## Development principles
- GitHub is the source of truth.
- Supabase migrations are reviewed and version-controlled.
- Cloudflare secrets are configured outside the repository.
- Tenant isolation and Row Level Security are mandatory.
- Inventory movements are auditable ledger entries; do not delete historical financial or stock records.
- Do not claim a feature is complete until its behavior has been tested.
