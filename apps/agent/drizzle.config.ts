import { defineConfig } from 'drizzle-kit';

// Migrations are generated, never pushed (PLAN §2.2): `pnpm --filter @rusuban/agent db:generate`.
export default defineConfig({
  dialect: 'sqlite',
  schema: './src/db/schema.ts',
  out: './drizzle',
});
