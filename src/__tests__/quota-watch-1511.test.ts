import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ALERT_AT, QUOTA, alertEmail, apiProblem, evaluate, main, probeApi, psqlProblem } from '../../scripts/quota-watch.mjs';
import { WARN_BYTES } from '../../scripts/backup/retention.mjs';
import { UPLOAD_LIMITS } from '@/lib/storage/upload-limits';

vi.mock('@/lib/supabase/server', () => ({ createAdminClient: vi.fn() }));

const project = (name: 'Prod' | 'Stage', over = {}) => ({ name, database: 0, storage: 0, newFiles: 0, tables: 0, r2Uploads: 0, ...over });
const problems = (prod = {}, stage = {}, backupBucket = 0) =>
  evaluate({ projects: [project('Prod', prod), project('Stage', stage)], backupBucket }).problems;

describe('evaluate', () => {
  it('is quiet on the sizes measured on 31 Dec 2026', () => {
    expect(problems({ database: 43e6, tables: 10e6 }, { database: 102e6, storage: 18e6, tables: 30e6 }, 0.4e9)).toEqual([]);
  });

  it.each([
    ['database', 'database size'],
    ['storage', 'file storage'],
  ] as const)('adds Prod and Stage together for %s', (key, text) => {
    const half = (QUOTA[key] * ALERT_AT[key]) / 2;
    expect(problems({ [key]: half }, { [key]: half - 1 })).toEqual([]);
    expect(problems({ [key]: half }, { [key]: half })[0]).toContain(text);
  });

  it('would have caught the bloated Stage database and the #1500 copies on the first day', () => {
    expect(problems({ database: 43e6 }, { database: 914e6 })).toHaveLength(1);
    expect(problems({}, { newFiles: 28_000 })[0]).toContain('28000 files');
  });

  it('allows as many new files as the app does', () => {
    expect(problems({ newFiles: UPLOAD_LIMITS.supabase.filesPerDay })).toEqual([]);
    expect(problems({ newFiles: UPLOAD_LIMITS.supabase.filesPerDay + 1 })).toHaveLength(1);
  });

  it('counts nightly Prod and weekly Stage backups as egress', () => {
    expect(problems({ tables: 80e6 })).toEqual([]);
    expect(problems({ tables: 81e6 })[0]).toContain('egress');
    expect(problems({ tables: 70e6 }, { tables: 70e6 })[0]).toContain('egress');
  });

  it('adds email files to the backups for R2, at the level the backup job warns at', () => {
    expect(QUOTA.r2 * ALERT_AT.r2).toBe(WARN_BYTES);
    expect(problems({ r2Uploads: 1e9 }, { r2Uploads: 1e9 }, 5e9)[0]).toContain('R2');
    expect(problems({ r2Uploads: 1e9 }, { r2Uploads: 1e9 }, 4.9e9)).toEqual([]);
  });
});

describe('the API probe', () => {
  it('reports a block, a silent project, and a key that cannot show a block', () => {
    expect(apiProblem('Stage', 402, true)).toContain('blocking Stage');
    expect(apiProblem('Prod', 540, false)).toContain('paused');
    expect(apiProblem('Prod', 0, false)).toContain('no connection');
    expect(apiProblem('Prod', 401, false)).toBeNull();
    expect(apiProblem('Stage', 401, true)).toContain('cannot be detected');
    expect(apiProblem('Stage', 200, true)).toBeNull();
  });

  it('sends the key, and tries again before it reports no answer', async () => {
    const fetchImpl = vi.fn().mockRejectedValueOnce(new Error('reset')).mockResolvedValue({ status: 200 });
    await expect(probeApi('Stage', 'ref', 'public-key', fetchImpl, 0)).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0][0]).toBe('https://ref.supabase.co/auth/v1/health');
    expect(fetchImpl.mock.calls[0][1].headers).toEqual({ apikey: 'public-key' });
  });

  it('reports a 402 at once', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ status: 402 });
    await expect(probeApi('Stage', 'ref', 'k', fetchImpl, 0)).resolves.toContain('402');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

it.each([
  [{ stderr: 'psql: error: invalid port number: "s3cret@host"' }, 'psql failed'],
  [{ stderr: 'could not translate host name "s3cret@host" to address' }, 'no connection to the database'],
  [{ stderr: 'FATAL: password authentication failed for user "s3cret"' }, 'the database refused the password'],
  [{ stderr: 'ERROR: permission denied for table s3cret' }, 'the database role may not read this'],
  [{ stderr: 's3cret', killed: true }, 'the query took too long'],
])('never repeats what psql printed: %j', (error, text) => {
  expect(psqlProblem(error)).toBe(text);
});

describe('a whole run', () => {
  const env = {
    PROD_DB_URL: 'p', STAGE_DB_URL: 's', REF_PROD: 'prod', REF_STAGE: 'stage', STAGE_ANON_KEY: 'k', BACKUP_BUCKET_JSON: '{"bytes":1}',
    ALERT_RESEND_API_KEY: 'key', ALERT_EMAIL_FROM: 'a@x.test', ALERT_EMAIL_TO: 'b@x.test',
  };
  const measureProject = async (name: string) => project(name as 'Prod' | 'Stage');
  const supabase = (stageStatus: number) =>
    vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      return { ok: true, status: url.includes('//stage.') ? stageStatus : url.includes('//prod.') ? 401 : 200 } as Response;
    });
  const emailText = (fetchImpl: ReturnType<typeof supabase>) => {
    const call = (fetchImpl.mock.calls as unknown as [string, { body: string }][]).find(([url]) => url.includes('resend'));
    return call ? (JSON.parse(call[1].body).text as string) : null;
  };
  beforeEach(() => { vi.spyOn(console, 'log').mockImplementation(() => {}); });

  it('passes, with no email, when all is well', async () => {
    const fetchImpl = supabase(200);
    await expect(main(env, { measureProject, fetchImpl })).resolves.toBe(0);
    expect(emailText(fetchImpl)).toBeNull();
  });

  it('fails and emails when Supabase is blocking', async () => {
    const fetchImpl = supabase(402);
    await expect(main(env, { measureProject, fetchImpl })).resolves.toBe(1);
    expect(emailText(fetchImpl)).toContain('HTTP 402');
  });

  it.each(['PROD_DB_URL', 'STAGE_DB_URL', 'REF_PROD', 'REF_STAGE', 'STAGE_ANON_KEY', 'BACKUP_BUCKET_JSON'])('fails when %s is missing', async (name) => {
    const fetchImpl = supabase(200);
    await expect(main({ ...env, [name]: '' }, { measureProject, fetchImpl })).resolves.toBe(1);
    expect(emailText(fetchImpl)).toContain(`${name} is not set`);
  });

  it('never prints a part of a connection string that psql cannot read', async () => {
    const fetchImpl = supabase(200);
    const url = 'postgresql://user:s3cret/part@host:54x/db';
    await expect(main({ ...env, PROD_DB_URL: url, STAGE_DB_URL: url }, { fetchImpl })).resolves.toBe(1);
    const printed = JSON.stringify(vi.mocked(console.log).mock.calls) + emailText(fetchImpl);
    expect(printed).toContain('Could not measure Prod');
    expect(printed).not.toMatch(/s3cret|part@host|54x/);
  });

  it('fails when a database cannot be read, and still reports the other one', async () => {
    const fetchImpl = supabase(200);
    const partial = async (name: string) => {
      if (name === 'Prod') throw new Error('psql failed');
      return project('Stage', { storage: 700e6 });
    };
    await expect(main(env, { measureProject: partial, fetchImpl })).resolves.toBe(1);
    expect(emailText(fetchImpl)).toMatch(/Could not measure Prod: psql failed[\s\S]*file storage/);
  });
});

it('runs every day, and keeps the email key away from pull requests', () => {
  const workflow = readFileSync('.github/workflows/quota-watch.yml', 'utf8');
  expect(workflow).toMatch(/^on:\n  schedule:\n    - cron: '7 5 \* \* \*'$/m);
  expect(workflow.match(/^.*secrets\.ALERT_RESEND_API_KEY.*$/gm)).toEqual([
    "          ALERT_RESEND_API_KEY: ${{ github.event_name != 'pull_request' && secrets.ALERT_RESEND_API_KEY || '' }}",
  ]);
  expect(workflow).toMatch(/^          STAGE_ANON_KEY: \$\{\{ vars\.STAGE_SUPABASE_ANON_KEY \}\}$/m);
});

it('sends the alert to every address', () => {
  const mail = alertEmail(['P1'], { ALERT_EMAIL_FROM: ' a@x.test ', ALERT_EMAIL_TO: 'b@x.test, c@x.test' });
  expect(mail).toMatchObject({ from: 'a@x.test', to: ['b@x.test', 'c@x.test'] });
  expect(mail.text).toContain('P1');
});
