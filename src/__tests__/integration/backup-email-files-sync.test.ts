import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';

// files-sync.sh against a stub rclone: nothing touches a real bucket.
const dir = mkdtempSync(join(tmpdir(), 'files-sync-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const calls = join(dir, 'calls.log');
writeFileSync(
  join(dir, 'rclone'),
  `#!/usr/bin/env bash
echo "$* => \${RCLONE_CONFIG_FILESCRYPT_REMOTE:-}" >> "${calls}"
case "$1" in
  obscure) echo "obscured" ;;
  size) echo '{"count":1,"bytes":1000,"sizeless":0}' ;;
  lsd) [ -z "\${FAIL_LIST:-}" ] || exit 1 ;;
esac
`
);
chmodSync(join(dir, 'rclone'), 0o755);

const BASE = {
  R2_ENDPOINT: 'https://backup.example.com',
  R2_ACCESS_KEY_ID: 'SENTINEL-r2id',
  R2_SECRET_ACCESS_KEY: 'SENTINEL-r2secret',
  R2_BUCKET: 'backups',
  FILES_CRYPT_PASSWORD: 'SENTINEL-pw1',
  FILES_CRYPT_PASSWORD2: 'SENTINEL-pw2',
};
const EMAIL = {
  EMAIL_FILES_R2_ENDPOINT: 'https://mail.example.com',
  EMAIL_FILES_R2_BUCKET: 'mail',
  EMAIL_FILES_R2_ACCESS_KEY_ID: 'SENTINEL-mailid',
  EMAIL_FILES_R2_SECRET_ACCESS_KEY: 'SENTINEL-mailsecret',
};

function run(args: string[], env: Record<string, string>) {
  writeFileSync(calls, '');
  const r = spawnSync('bash', ['scripts/backup/files-sync.sh', ...args], {
    encoding: 'utf8',
    env: { PATH: `${dir}:${process.env.PATH}`, ...BASE, ...env } as unknown as NodeJS.ProcessEnv,
  });
  const lines = readFileSync(calls, 'utf8').trim().split('\n').filter(Boolean);
  return { status: r.status, output: r.stdout + r.stderr, calls: lines, sync: lines.filter((l) => l.startsWith('sync')) };
}

describe('files-sync.sh <env> email', () => {
  it('does nothing, and says so, when the bucket is not configured', () => {
    const r = run(['prod', 'email'], {});
    expect(r.status).toBe(0);
    expect(r.output).toContain('::notice::');
    expect(r.calls).toEqual([]);
  });

  it.each(Object.keys(EMAIL))('fails when only %s is missing', (name) => {
    const r = run(['prod', 'email'], { ...EMAIL, [name]: '' });
    expect(r.status).toBe(1);
    expect(r.output).toContain(`${name} is not set`);
    expect(r.calls).toEqual([]);
  });

  it('mirrors the bucket into its own encrypted folder, apart from the Supabase mirror', () => {
    const r = run(['prod', 'email'], EMAIL);
    expect(r.status).toBe(0);
    expect(r.sync).toHaveLength(1);
    expect(r.sync[0]).toMatch(
      /^sync EMAILFILES:mail FILESCRYPT:current --backup-dir FILESCRYPT:deleted\/\d{4}-\d\d-\d\d .*=> R2:backups\/files\/prod-email$/
    );
    expect(r.output).not.toContain('SENTINEL');
    // Old deleted/ folders are purged and the bucket size is checked, as for the Supabase mirror.
    expect(r.calls.some((c) => c.startsWith('lsd FILESCRYPT:deleted'))).toBe(true);
    expect(r.calls.some((c) => c.startsWith('size R2:backups'))).toBe(true);
  });

  it('does not sync when the source cannot be listed', () => {
    const r = run(['prod', 'email'], { ...EMAIL, FAIL_LIST: '1' });
    expect(r.status).not.toBe(0);
    expect(r.calls.some((c) => c.startsWith('lsd EMAILFILES:mail'))).toBe(true);
    expect(r.sync).toEqual([]);
  });

  it('refuses to mirror the backup bucket into itself', () => {
    const r = run(['prod', 'email'], { ...EMAIL, EMAIL_FILES_R2_BUCKET: 'backups' });
    expect(r.status).toBe(1);
    expect(r.calls).toEqual([]);
  });
});

describe('files-sync.sh arguments', () => {
  it('still mirrors Supabase Storage by default', () => {
    const storage = { STORAGE_S3_ENDPOINT: 'x', STORAGE_S3_REGION: 'x', STORAGE_S3_ACCESS_KEY_ID: 'x', STORAGE_S3_SECRET_ACCESS_KEY: 'x' };
    const r = run(['prod'], storage);
    expect(r.status).toBe(0);
    expect(r.sync[0]).toMatch(/^sync SUPA: FILESCRYPT:current .*=> R2:backups\/files\/prod$/);
  });

  it.each([[['dev']], [['prod', 'other']], [[]]])('rejects %j', (args) => {
    expect(run(args as string[], EMAIL).status).toBe(2);
  });
});

it('the nightly Prod job runs the email mirror with its own secrets', () => {
  const workflow = readFileSync('.github/workflows/backup-database.yml', 'utf8');
  const prod = workflow.slice(workflow.indexOf('\n  prod:'), workflow.indexOf('\n  stage:'));
  expect(prod).toContain('run: bash scripts/backup/files-sync.sh prod email');
  for (const name of Object.keys(EMAIL)) expect(prod).toContain(`${name}: \${{ secrets.PROD_${name} }}`);
});
