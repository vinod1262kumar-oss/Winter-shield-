import 'dotenv/config';
import { defineConfig } from 'prisma/config';
import { normalizePostgresUrl, stripSurroundingQuotes } from './server/config/postgresUrl.ts';

const rawDirectUrl = stripSurroundingQuotes(process.env['DIRECT_URL']);
const normalizedDirectUrl = rawDirectUrl ? normalizePostgresUrl(rawDirectUrl) : null;

export default defineConfig({
  schema: 'prisma/schema.prisma',
  migrations: {
    path: 'prisma/migrations',
  },
  datasource: {
    url: normalizedDirectUrl ?? '',
  },
});
