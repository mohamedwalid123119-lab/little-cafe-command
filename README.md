# CAFE OS

Multi-tenant cafe operations SaaS built with React, TypeScript, TanStack Start, Supabase (PostgreSQL + Auth), and Cloudflare Workers.

## Architecture
- **Source control:** GitHub
- **Runtime and deployment:** Cloudflare Workers
- **Database and authentication:** Supabase
- **Frontend:** React + TypeScript + TanStack Start
- **Schema:** Drizzle plus reviewed SQL migrations in `supabase/migrations/`

## Production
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

## Commands
```sh
bun run dev
bun run lint
bun run test
bun run build
bun run deploy
bun run build:control
bun run deploy:control
```

## Engineering rules
- GitHub is the source of truth.
- Supabase migrations are reviewed and version-controlled.
- Cloudflare secrets are configured outside the repository.
- Tenant isolation and Row Level Security are mandatory.
- Inventory movements are auditable ledger entries; never delete historical financial or stock records.
- Do not claim a feature is complete until tested.
