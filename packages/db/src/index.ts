import { Pool, PoolClient } from 'pg';
import type { PgBoss } from 'pg-boss' with { 'resolution-mode': 'import' };

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  max: Number(process.env.PG_POOL_MAX || 12),
});
export async function tx<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const value = await fn(client);
    await client.query('COMMIT');
    return value;
  } catch (error) {
    await client.query('ROLLBACK').catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}
export const queueName = 'meeting-process';
let starting: Promise<PgBoss> | undefined;
export function queueDb(client: PoolClient) {
  return { executeSql: (text: string, values?: unknown[]) => client.query(text, values) };
}
export function startQueue(): Promise<PgBoss> {
  if (!starting)
    starting = (async () => {
      if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required');
      const { PgBoss } = await import('pg-boss');
      const boss = new PgBoss({ connectionString: process.env.DATABASE_URL, schema: 'pgboss', max: 3 });
      boss.on('error', (error: Error) => console.error('queue:', error.name));
      await boss.start();
      await boss.createQueue(queueName, {
        retryLimit: 3,
        retryDelay: 5,
        retryBackoff: true,
        expireInSeconds: 600,
      });
      return boss;
    })().catch((e) => {
      starting = undefined;
      throw e;
    });
  return starting;
}
export async function enqueue(client: PoolClient, stage: string, payload: Record<string, unknown>) {
  const boss = await startQueue();
  const id = await boss.send(
    queueName,
    { ...payload, stage },
    { db: queueDb(client), ...(stage === 'research' ? { expireInSeconds: 2400 } : {}) },
  );
  if (!id) throw new Error('队列没有接受本次任务');
  return id;
}
