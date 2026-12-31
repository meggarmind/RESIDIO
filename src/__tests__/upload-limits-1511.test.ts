import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createAdminClient: () => ({ rpc: mocks.rpc }) }));

import { UPLOAD_LIMITS, withUploadLimit } from '@/lib/storage/upload-limits';

let verdict: { data: unknown; error: { message: string } | null };
const released = () => mocks.rpc.mock.calls.filter(([fn]) => fn === 'release_storage_upload');

beforeEach(() => {
  vi.clearAllMocks();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  verdict = { data: 'ok', error: null };
  mocks.rpc.mockImplementation(async (fn: string) => (fn === 'reserve_storage_upload' ? verdict : { data: null, error: null }));
});

describe('withUploadLimit', () => {
  it('reserves the size against the limits of the store, then uploads', async () => {
    const upload = vi.fn(async () => ({ error: null }));
    await expect(withUploadLimit('supabase', 123, upload)).resolves.toEqual({ error: null });
    expect(mocks.rpc).toHaveBeenCalledWith('reserve_storage_upload', {
      p_store: 'supabase',
      p_bytes: 123,
      p_max_daily_files: UPLOAD_LIMITS.supabase.filesPerDay,
      p_max_daily_bytes: UPLOAD_LIMITS.supabase.bytesPerDay,
      p_max_total_bytes: UPLOAD_LIMITS.supabase.totalBytes,
    });
    expect(upload).toHaveBeenCalledOnce();
    expect(released()).toHaveLength(0);
  });

  it.each([
    ['the daily limit', { data: 'daily', error: null }, /daily limit/],
    ['the total limit', { data: 'total', error: null }, /storage is full/],
    ['an unreadable count', { data: null, error: { message: 'down' } }, /could not be checked/],
    ['an unknown answer', { data: null, error: null }, /could not be checked/],
  ])('never uploads on %s', async (_name, answer, message) => {
    verdict = answer;
    const upload = vi.fn(async () => ({ error: null }));
    expect((await withUploadLimit('r2', 1, upload)).error?.message).toMatch(message);
    expect(upload).not.toHaveBeenCalled();
    expect(released()).toHaveLength(0);
  });

  it('gives the reservation back when the store refuses the file', async () => {
    const result = await withUploadLimit('supabase', 7, async () => ({ error: { message: 'no' } }));
    expect(result.error?.message).toBe('no');
    expect(released()).toEqual([['release_storage_upload', { p_store: 'supabase', p_bytes: 7 }]]);
  });

  it('gives the reservation back and rethrows when the upload throws', async () => {
    await expect(withUploadLimit('r2', 7, async () => { throw new Error('timeout'); })).rejects.toThrow('timeout');
    expect(released()).toHaveLength(1);
  });

  it('keeps one environment that loops for a month inside the 10 GB of Cloudflare R2', () => {
    expect(UPLOAD_LIMITS.r2.bytesPerDay * 31).toBeLessThanOrEqual(7_000_000_000);
    expect(UPLOAD_LIMITS.r2.filesPerDay * 31 * 2).toBeLessThan(1_000_000);
  });

  it('keeps Prod and Stage together inside the 1 GB Supabase allows', () => {
    expect(UPLOAD_LIMITS.supabase.totalBytes! * 2).toBeLessThanOrEqual(800_000_000);
  });
});

describe('upload call sites', () => {
  const root = path.join(process.cwd(), 'src');
  const files = (readdirSync(root, { recursive: true }) as string[]).filter(
    (f) => /\.tsx?$/.test(f) && !f.includes('__tests__') && !/\.test\.tsx?$/.test(f)
  );

  // `deps.upload` in report-proof.ts is the injected function whose real body is itself wrapped.
  const anyUpload = /(?<!\bdeps)\s*\.(?:upload|uploadToSignedUrl|createSignedUploadUrl)\(|\.storage\s*\.from\(.*?\)\s*\.(?:update|copy)\(/g;
  const wrappedUpload = /withUploadLimit\('supabase', [^;]*?=>\s*\w+(?:\(\))?\s*\.storage\s*\.from\([^)]*\)\s*\.upload\(/g;
  const unwrapped = (code: string) => [...code.matchAll(anyUpload)].length - [...code.matchAll(wrappedUpload)].length;

  it('sends every Supabase storage upload through the limit', () => {
    let uploads = 0;
    for (const file of files) {
      const code = readFileSync(path.join(root, file), 'utf8');
      expect(unwrapped(code), `${file}: wrap this upload in withUploadLimit()`).toBe(0);
      uploads += [...code.matchAll(wrappedUpload)].length;
    }
    // Guards the pattern itself: it must still find the known call sites.
    expect(uploads).toBeGreaterThanOrEqual(8);
  });

  it.each([
    `await s.storage.from('x').upload(p, f)`,
    `const bucket = s.storage.from('x'); await bucket.upload(p, f)`,
    `await s.storage.from(name(1)).upload(p, f)`,
    `await s.storage.from('x').createSignedUploadUrl(p)`,
    `await s.storage.from('x').update(p, f)`,
    `await s.storage.from('x').copy(p, q)`,
  ])('notices an upload without the limit: %s', (code) => {
    expect(unwrapped(code)).toBe(1);
  });

  it('writes to R2 from one file only, through the limit', () => {
    const r2 = files.filter((f) => /aws4fetch|@aws-sdk|r2\.cloudflarestorage/.test(readFileSync(path.join(root, f), 'utf8')));
    expect(r2.map((f) => f.split(path.sep).join('/'))).toEqual(['lib/email-imports/email-file-store.ts']);
    const code = readFileSync(path.join(root, r2[0]), 'utf8');
    expect(code.match(/await r2Request\([^)]*'PUT'/g)).toHaveLength(1);
    expect(code).toMatch(/withUploadLimit\('r2', size, async \(\) => \{\s*try \{\s*await r2Request\(r2, 'PUT'/);
  });
});
