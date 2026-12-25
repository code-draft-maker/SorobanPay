import { getPool } from '../db/pool';

const ROLE_REQUIRED_MIGRATIONS: Record<string, string[]> = {
  indexer: ['20240101000006_create_indexer_state', '20240101000008_event_deduplication'],
  retry_worker: ['20240101000005_create_payment_retries'],
  api: ['20240101000001_create_events', '20240101000004_create_webhook_tables'],
};

export async function assertCompatibleSchema(): Promise<void> {
  const role = (process.env.SERVICE_ROLE ?? '').trim();
  const configured = (process.env.REQUIRED_MIGRATION_VERSIONS ?? '')
    .split(',')
    .map((version) => version.trim())
    .filter(Boolean);
  const required = [...new Set([...(ROLE_REQUIRED_MIGRATIONS[role] ?? []), ...configured])];
  if (required.length === 0) return;

  const pool = getPool();
  const tables = await pool.query<{ table_name: string }>(`
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = 'public'
      AND table_name IN ('knex_migrations', 'prisma_migrations', '_prisma_migrations')
  `);

  let applied: string[] = [];
  if (tables.rows.some((row) => row.table_name === 'knex_migrations')) {
    const result = await pool.query<{ name: string }>(
      'SELECT name FROM knex_migrations',
    );
    applied = result.rows.map((row) => row.name);
  } else if (tables.rows.some((row) => row.table_name === '_prisma_migrations')) {
    const result = await pool.query<{ migration_name: string }>(
      'SELECT migration_name FROM "_prisma_migrations" WHERE finished_at IS NOT NULL',
    );
    applied = result.rows.map((row) => row.migration_name);
  } else if (tables.rows.some((row) => row.table_name === 'prisma_migrations')) {
    const result = await pool.query<{ migration_name: string }>(
      'SELECT migration_name FROM prisma_migrations WHERE finished_at IS NOT NULL',
    );
    applied = result.rows.map((row) => row.migration_name);
  }

  const missing = required.filter(
    (version) => !applied.some((migration) => migration.includes(version)),
  );
  if (missing.length > 0) {
    throw new Error(
      `Incompatible database schema for service role ${role || 'default'}: ` +
        `missing required migrations [${missing.join(', ')}]. ` +
        'Run the pending migrations for this deployment before starting this role.',
    );
  }
}
