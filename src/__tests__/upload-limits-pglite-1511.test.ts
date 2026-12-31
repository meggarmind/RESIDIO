import { afterAll, beforeAll, beforeEach, afterEach, describe, expect, it } from 'vitest';
import type { PGlite } from '@electric-sql/pglite';
import { loadSchema } from '@/__tests__/helpers/pglite-schema';

/** #1511: the upload limits and the daily clean-up, run from the real migrations in PGlite. */

let db: PGlite;
const reserve = async (store: string, bytes: number, files = 3, daily = 100, total: number | null = null) =>
  (await db.query<{ v: string }>('SELECT public.reserve_storage_upload($1, $2, $3, $4, $5) AS v', [store, bytes, files, daily, total])).rows[0].v;
const usage = async (store: string) =>
  (await db.query<{ files: number; bytes: number }>('SELECT files, bytes::int AS bytes FROM public.storage_upload_usage WHERE store = $1', [store])).rows[0];

beforeAll(async () => {
  db = await loadSchema();
}, 180_000);
afterAll(async () => db?.close());
beforeEach(async () => { await db.exec('BEGIN'); });
afterEach(async () => { await db.exec('ROLLBACK'); });

describe('reserve_storage_upload', () => {
  it('counts uploads up to the daily file limit, per store', async () => {
    expect([await reserve('r2', 1), await reserve('r2', 1), await reserve('r2', 1), await reserve('r2', 1)]).toEqual(['ok', 'ok', 'ok', 'daily']);
    expect(await usage('r2')).toEqual({ files: 3, bytes: 3 });
    expect(await reserve('supabase', 1)).toBe('ok');
  });

  it('refuses an upload that would pass the daily byte limit, and counts nothing for it', async () => {
    expect(await reserve('r2', 101)).toBe('daily');
    expect(await reserve('r2', 100)).toBe('ok');
    expect(await reserve('r2', 1)).toBe('daily');
    expect(await usage('r2')).toEqual({ files: 1, bytes: 100 });
  });

  it('starts again on a new day', async () => {
    await db.exec(`INSERT INTO public.storage_upload_usage VALUES ('r2', (now() AT TIME ZONE 'utc')::date - 1, 3, 100)`);
    expect(await reserve('r2', 100)).toBe('ok');
  });

  it('holds Supabase under the total of the files already stored', async () => {
    await db.exec(`INSERT INTO storage.objects (bucket_id, name, metadata) VALUES ('documents', 'a', '{"size": 60}'), ('logos', 'b', '{"size": 30}'), ('logos', 'c', NULL)`);
    expect(await reserve('supabase', 11, 3, 100, 100)).toBe('total');
    expect(await usage('supabase')).toEqual({ files: 0, bytes: 0 });
    expect(await reserve('supabase', 10, 3, 100, 100)).toBe('ok');
    expect(await reserve('r2', 11, 3, 100, 100)).toBe('ok');
  });

  it('gives a reservation back', async () => {
    await reserve('r2', 40);
    await db.query(`SELECT public.release_storage_upload('r2', 40)`);
    expect(await usage('r2')).toEqual({ files: 0, bytes: 0 });
  });

  it.each(['anon', 'authenticated'])('is closed to %s', async (role) => {
    await db.exec(`SET LOCAL row_security = on; SET LOCAL ROLE ${role}`);
    for (const sql of [
      `SELECT public.reserve_storage_upload('r2', 1, 1, 1)`,
      `SELECT public.release_storage_upload('r2', 1)`,
      'SELECT public.purge_operational_logs()',
      'SELECT * FROM public.storage_upload_usage',
    ]) {
      await db.exec('SAVEPOINT s');
      await expect(db.query(sql), sql).rejects.toThrow(/permission denied/);
      await db.exec('ROLLBACK TO SAVEPOINT s');
    }
  });

  it('is open to the service role', async () => {
    await db.exec('SET LOCAL ROLE service_role');
    expect(await reserve('r2', 1)).toBe('ok');
  });
});

describe('purge_operational_logs', () => {
  it('deletes only old log rows and old, empty, scheduled imports', async () => {
    await db.exec(`
      INSERT INTO public.system_action_log (source, action, outcome, occurred_at) VALUES
        ('old', 'x', 'success', now() - interval '91 days'), ('kept', 'x', 'success', now() - interval '89 days');
      INSERT INTO public.email_imports (source_email, trigger_type, emails_fetched, created_at) VALUES
        ('old-empty', 'cron', 0, now() - interval '31 days'),
        ('recent-empty', 'cron', 0, now() - interval '29 days'),
        ('old-with-mail', 'cron', 2, now() - interval '31 days'),
        ('old-manual', 'manual', 0, now() - interval '31 days'),
        ('old-referenced', 'cron', 0, now() - interval '31 days'),
        ('old-transaction', 'cron', 0, now() - interval '31 days'),
        ('old-payment', 'cron', 0, now() - interval '31 days');
      INSERT INTO public.email_messages (email_import_id, gmail_message_id)
        SELECT id, 'm1' FROM public.email_imports WHERE source_email = 'old-referenced';
      -- Only these two rows point at their import; the other parents they need are left out.
      SET LOCAL session_replication_role = replica;
      INSERT INTO public.email_transactions (email_import_id, email_message_id)
        SELECT id, gen_random_uuid() FROM public.email_imports WHERE source_email = 'old-transaction';
      INSERT INTO public.payment_records (email_import_id, resident_id, amount)
        SELECT id, gen_random_uuid(), 1 FROM public.email_imports WHERE source_email = 'old-payment';
      SET LOCAL session_replication_role = origin;
    `);
    const { rows } = await db.query<{ r: unknown }>('SELECT public.purge_operational_logs() AS r');
    expect(rows[0].r).toEqual({ systemActionLogs: 1, emptyEmailImports: 1 });
    expect((await db.query<{ s: string }>('SELECT source AS s FROM public.system_action_log')).rows).toEqual([{ s: 'kept' }]);
    const left = (await db.query<{ s: string }>('SELECT source_email AS s FROM public.email_imports ORDER BY 1')).rows.map((r) => r.s);
    expect(left).toEqual(['old-manual', 'old-payment', 'old-referenced', 'old-transaction', 'old-with-mail', 'recent-empty']);
  });
});
