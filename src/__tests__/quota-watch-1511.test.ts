import { describe, expect, it, vi } from 'vitest';
import { ALERT_AT, QUOTA, alertEmail, apiProblem, evaluate, probeApi } from '../../scripts/quota-watch.mjs';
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
  it('reports a blocked project and a silent one, and accepts the answer to a request with no key', () => {
    expect(apiProblem('Prod', 402)).toContain('blocking Prod');
    expect(apiProblem('Prod', 540)).toContain('paused');
    expect(apiProblem('Prod', 0)).toContain('no connection');
    expect(apiProblem('Prod', 401)).toBeNull();
  });

  it('tries again before it reports no answer', async () => {
    const fetchImpl = vi.fn().mockRejectedValueOnce(new Error('reset')).mockResolvedValue({ status: 401 });
    await expect(probeApi('Prod', 'ref', fetchImpl, 0)).resolves.toBeNull();
    expect(fetchImpl).toHaveBeenCalledTimes(2);
    expect(fetchImpl.mock.calls[0][0]).toBe('https://ref.supabase.co/rest/v1/');
  });

  it('reports a 402 at once', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({ status: 402 });
    await expect(probeApi('Stage', 'ref', fetchImpl, 0)).resolves.toContain('402');
    expect(fetchImpl).toHaveBeenCalledOnce();
  });
});

it('sends the alert to every address', () => {
  const mail = alertEmail(['P1'], { ALERT_EMAIL_FROM: ' a@x.test ', ALERT_EMAIL_TO: 'b@x.test, c@x.test' });
  expect(mail).toMatchObject({ from: 'a@x.test', to: ['b@x.test', 'c@x.test'] });
  expect(mail.text).toContain('P1');
});
