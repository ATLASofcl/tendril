import pg, { type Pool, type PoolClient, type QueryResult, type QueryResultRow } from "pg";

// Keep PostgreSQL DATE columns as canonical YYYY-MM-DD strings across all timezones.
pg.types.setTypeParser(pg.types.builtins.DATE, (val: string) => val);

export type DbPool = Pool;
export type DbClient = PoolClient;

export interface Queryable {
  query<R extends QueryResultRow = QueryResultRow>(
    text: string,
    values?: readonly unknown[],
  ): Promise<QueryResult<R>>;
}

export function createDbPool(databaseUrl: string): DbPool {
  return new pg.Pool({
    connectionString: databaseUrl,
    max: 10,
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 5_000,
  });
}

export async function withTransaction<T>(
  pool: DbPool,
  fn: (client: DbClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
