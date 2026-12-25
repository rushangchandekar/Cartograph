import { Pool, types, type PoolClient } from "pg";

// pg returns timestamptz as a Date; PostgREST returned an ISO string, and every
// row interface in this app is typed against that. Normalise once here instead of
// converting at each read. pg's own parser does the text handling first.
const pgTimestamp = types.getTypeParser(1184 /* timestamptz */);
types.setTypeParser(1184, (value: string) => {
  const parsed = pgTimestamp(value);
  return parsed instanceof Date ? parsed.toISOString() : value;
});

// Pooled (-pooler) connection for normal queries. Migrations and LISTEN use the
// direct connection: PgBouncer here runs in transaction mode.
let pool: Pool | null = null;

export function getPool(): Pool {
  if (!pool) {
    pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 5 });
  }
  return pool;
}

export type OrgClient = PoolClient;

/**
 * Runs work inside a transaction that sets the app.user_id / app.org_id settings
 * the RLS policies read. No query filters rows by org in application code.
 */
export async function withOrgScope<T>(
  orgId: string,
  userId: string,
  fn: (client: OrgClient) => Promise<T>,
): Promise<T> {
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]);
    await client.query("SELECT set_config('app.org_id', $1, true)", [orgId]);
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

/**
 * A direct connection that keeps its session, for LISTEN/NOTIFY. Its own Pool of
 * one rather than the shared pool, so the listener cannot hop backends.
 */
export async function listenConnection(): Promise<{
  client: PoolClient;
  close: () => Promise<void>;
}> {
  const session = new Pool({
    connectionString: process.env.DATABASE_URL_UNPOOLED,
    max: 1,
  });
  const client = await session.connect();
  // Neon kills long-lived sessions on compute idle/restart; that is expected,
  // not a failure to report.
  client.on("error", () => {});
  return {
    client,
    close: async () => {
      client.removeAllListeners("error");
      client.release();
      await session.end();
    },
  };
}
