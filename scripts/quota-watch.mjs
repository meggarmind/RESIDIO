// Daily check of the Supabase Free and Cloudflare R2 limits (#1511), for .github/workflows/quota-watch.yml.
//
// Supabase counts Prod and Stage together and blocks both (HTTP 402) when a limit is passed. The
// alerts are set well below each limit, so there is time to act. The check reads the databases
// directly, which still works while Supabase refuses the apps' own requests.
//
//   node scripts/quota-watch.mjs
// Env: PROD_DB_URL, STAGE_DB_URL (session pooler), REF_PROD, REF_STAGE (project refs),
//      STAGE_ANON_KEY (Stage's public browser key),
//      BACKUP_BUCKET_JSON (`rclone size --json` of the backup bucket).
//      Optional: ALERT_RESEND_API_KEY, ALERT_EMAIL_FROM, ALERT_EMAIL_TO to email the problems.
//
// Exits 1 when there is a problem or something could not be measured. Prints sizes only: no
// connection string, file name or row content.

import { execFile } from 'node:child_process';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const run = promisify(execFile);

const MB = 1e6;
const GB = 1e9;

/** Free-plan quotas, checked 31 Dec 2026: supabase.com/pricing, developers.cloudflare.com/r2/pricing. */
export const QUOTA = {
  database: 500 * MB, // all projects together
  storage: 1 * GB, // all projects together
  egress: 5 * GB, // per month, all projects together
  r2: 10 * GB, // whole Cloudflare account
};

/** Alert at this share of each quota. R2 matches WARN_BYTES in scripts/backup/retention.mjs. */
export const ALERT_AT = { database: 0.6, storage: 0.6, egress: 0.5, r2: 0.7 };

/**
 * The app's own daily limit (src/lib/storage/upload-limits.ts). More means a bypass or, rarely, two
 * full days that overlap: the app counts by UTC day, this counts the last 24 hours.
 */
export const MAX_NEW_FILES = 1000;

// Backups in a 31-day month: Prod nightly, Stage weekly (.github/workflows/backup-database.yml).
const BACKUPS_PER_MONTH = { Prod: 31, Stage: 5 };

export const USAGE_SQL = `select json_build_object(
  'database', (select sum(pg_database_size(datname)) from pg_database),
  'storage', (select coalesce(sum((metadata->>'size')::bigint), 0) from storage.objects),
  'newFiles', (select count(*) from storage.objects where created_at > now() - interval '24 hours'),
  'tables', (select coalesce(sum(pg_table_size(relid)), 0) from pg_stat_user_tables),
  'hasUploadUsage', to_regclass('public.storage_upload_usage') is not null)`;

export const R2_UPLOADS_SQL = `select coalesce(sum(bytes), 0) from public.storage_upload_usage where store = 'r2'`;

const size = (bytes) => (bytes >= GB ? `${(bytes / GB).toFixed(2)} GB` : `${(bytes / MB).toFixed(0)} MB`);

/**
 * @param {{ projects: Array<{ name: 'Prod' | 'Stage', database: number, storage: number, newFiles: number, tables: number, r2Uploads: number }>, backupBucket: number }} usage
 * @returns {{ lines: string[], problems: string[] }}
 */
export function evaluate({ projects, backupBucket }) {
  const sum = (key) => projects.reduce((total, project) => total + project[key], 0);
  const each = (key) => projects.map((p) => `${p.name} ${size(p[key])}`).join(', ');
  const checks = [
    { key: 'database', label: 'Supabase database size', used: sum('database'), detail: each('database') },
    { key: 'storage', label: 'Supabase file storage', used: sum('storage'), detail: each('storage') },
    {
      key: 'egress',
      label: 'Supabase egress used by backups in a month, at most',
      used: projects.reduce((total, p) => total + p.tables * BACKUPS_PER_MONTH[p.name], 0),
      detail: 'app traffic is not included',
    },
    {
      key: 'r2',
      label: 'Cloudflare R2 storage, at most',
      used: backupBucket + sum('r2Uploads'),
      detail: `backups ${size(backupBucket)}, email files ${size(sum('r2Uploads'))}`,
    },
  ];

  const lines = [];
  const problems = [];
  for (const { key, label, used, detail } of checks) {
    const line = `${label}: ${size(used)} of ${size(QUOTA[key])} (${Math.round((used / QUOTA[key]) * 100)}%; ${detail})`;
    lines.push(line);
    if (used >= QUOTA[key] * ALERT_AT[key]) problems.push(`${line}. The alert level is ${ALERT_AT[key] * 100}%.`);
  }
  for (const { name, newFiles } of projects) {
    lines.push(`${name}: ${newFiles} new files in Supabase storage in the last 24 hours`);
    if (newFiles > MAX_NEW_FILES) {
      problems.push(`${name} stored ${newFiles} files in the last 24 hours. A job may be repeating its uploads.`);
    }
  }
  return { lines, problems };
}

/**
 * The problem a project's API answer shows, or null. Supabase checks the key before the block, so a
 * request without a key gets 401 even while the project is blocked: only a keyed request shows a 402.
 */
export function apiProblem(name, status, keyed) {
  if (status === 402) return `Supabase is blocking ${name} (HTTP 402): a free-plan limit was passed. Prod and Stage are blocked together.`;
  if (status === 0 || status >= 500) return `Supabase does not answer for ${name} (${status || 'no connection'}). The project may be paused.`;
  if (keyed && status !== 200) return `Supabase answered ${status} to ${name}'s key, so a block cannot be detected. Check STAGE_SUPABASE_ANON_KEY.`;
  return null;
}

export async function probeApi(name, ref, key, fetchImpl = fetch, waitMs = 10_000) {
  let status = 0;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((done) => setTimeout(done, waitMs));
    try {
      const response = await fetchImpl(`https://${ref}.supabase.co/auth/v1/health`, {
        headers: key ? { apikey: key } : {},
        signal: AbortSignal.timeout(15_000),
      });
      status = response.status;
    } catch {
      status = 0;
    }
    if (status !== 0 && status < 500) break;
  }
  return apiProblem(name, status, Boolean(key));
}

/** A fixed text for a psql failure. psql can repeat parts of the connection string, so its own text is never used. */
export function psqlProblem(error) {
  const text = String(error?.stderr ?? '');
  if (error?.killed) return 'the query took too long';
  if (/password authentication failed/i.test(text)) return 'the database refused the password';
  if (/permission denied/i.test(text)) return 'the database role may not read this';
  if (/could not (connect|translate)|connection to server|timeout/i.test(text)) return 'no connection to the database';
  return 'psql failed';
}

async function query(url, sql) {
  try {
    const { stdout } = await run('psql', ['--no-psqlrc', '--no-password', '--tuples-only', '--no-align', '--command', sql, url], { timeout: 60_000 });
    return stdout.trim();
  } catch (error) {
    throw new Error(psqlProblem(error));
  }
}

async function measure(name, url) {
  const usage = JSON.parse(await query(url, USAGE_SQL));
  const r2Uploads = usage.hasUploadUsage ? Number(await query(url, R2_UPLOADS_SQL)) : 0;
  return { name, ...usage, database: Number(usage.database), r2Uploads };
}

export function alertEmail(problems, env) {
  return {
    from: env.ALERT_EMAIL_FROM.trim(),
    to: env.ALERT_EMAIL_TO.split(',').map((address) => address.trim()).filter(Boolean),
    subject: '[Residio] Free-plan limits need attention',
    text: [...problems, '', 'What to do: docs/deployment/hosting-plan.md, "Free-plan limits".'].join('\n'),
  };
}

export async function main(env, { measureProject = measure, fetchImpl = fetch } = {}) {
  const problems = [];
  const attempt = async (what, task) => {
    try {
      return await task();
    } catch (error) {
      problems.push(`Could not measure ${what}: ${error.message}`);
      return null;
    }
  };
  const required = (name) => {
    if (!env[name]?.trim()) throw new Error(`${name} is not set`);
    return env[name].trim();
  };

  const [prod, stage, bucket, ...blocked] = await Promise.all([
    attempt('Prod', () => measureProject('Prod', required('PROD_DB_URL'))),
    attempt('Stage', () => measureProject('Stage', required('STAGE_DB_URL'))),
    attempt('the R2 backup bucket', () => {
      const { bytes } = JSON.parse(required('BACKUP_BUCKET_JSON'));
      if (!Number.isFinite(bytes)) throw new Error('rclone gave no size');
      return bytes;
    }),
    attempt('the Prod API', () => probeApi('Prod', required('REF_PROD'), undefined, fetchImpl)),
    attempt('the Stage API', () => probeApi('Stage', required('REF_STAGE'), required('STAGE_ANON_KEY'), fetchImpl)),
  ]);
  problems.push(...blocked.filter(Boolean));

  const result = evaluate({ projects: [prod, stage].filter(Boolean), backupBucket: bucket ?? 0 });
  problems.push(...result.problems);
  for (const line of result.lines) console.log(line);
  for (const problem of problems) console.log(`::error::${problem}`);
  if (problems.length === 0) return 0;

  if (env.ALERT_RESEND_API_KEY && env.ALERT_EMAIL_FROM && env.ALERT_EMAIL_TO) {
    const response = await fetchImpl('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.ALERT_RESEND_API_KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(alertEmail(problems, env)),
      signal: AbortSignal.timeout(15_000),
    }).catch(() => null);
    console.log(response?.ok ? 'Alert email sent.' : `::error::The alert email was not sent (${response?.status ?? 'no connection'}).`);
  } else {
    console.log('No alert email: the ALERT_ settings are not given to this run.');
  }
  return 1;
}

const isMain = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (isMain) process.exitCode = await main(process.env);
