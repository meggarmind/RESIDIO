import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ createAdminClient: vi.fn(), withUploadLimit: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createAdminClient: mocks.createAdminClient }));
vi.mock('@/lib/storage/upload-limits', () => ({ withUploadLimit: mocks.withUploadLimit }));

import {
  assertEmailFileStoreConfigured,
  readEmailFile,
  removeEmailFiles,
  saveEmailFile,
} from '@/lib/email-imports/email-file-store';

const SECRET = 'SENTINEL-secret';
const R2 = {
  EMAIL_FILES_R2_ENDPOINT: 'https://acct.r2.example.com/',
  EMAIL_FILES_R2_BUCKET: 'mail',
  EMAIL_FILES_R2_ACCESS_KEY_ID: 'SENTINEL-id',
  EMAIL_FILES_R2_SECRET_ACCESS_KEY: SECRET,
};
const stubR2 = (env: Partial<Record<keyof typeof R2, string>>) => {
  for (const name of Object.keys(R2) as Array<keyof typeof R2>) vi.stubEnv(name, env[name] ?? '');
};
const pdf = Buffer.from([0x25, 0x50, 0x44, 0x46, 0x00, 0xff, 0xfe]);

const requests: Request[] = [];
let respond: (request: Request) => Response;
const bucket = { upload: vi.fn(), download: vi.fn(), remove: vi.fn() };
const from = vi.fn(() => bucket);

beforeEach(() => {
  vi.clearAllMocks();
  requests.length = 0;
  respond = () => new Response(null, { status: 200 });
  vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
    requests.push(request);
    return respond(request);
  }));
  mocks.createAdminClient.mockReturnValue({ storage: { from } });
  bucket.upload.mockResolvedValue({ error: null });
  bucket.download.mockResolvedValue({ data: new Blob([pdf]), error: null });
  bucket.remove.mockResolvedValue({ error: null });
  mocks.withUploadLimit.mockImplementation((_store: string, _bytes: number, upload: () => unknown) => upload());
  stubR2({});
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const messageOf = async (run: () => Promise<unknown>) => {
  try {
    await run();
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error('expected a rejection');
};

describe('the upload limit (#1511)', () => {
  it.each([
    ['supabase', {}],
    ['r2', R2],
  ])('counts the bytes for %s and stores nothing when refused', async (store, env) => {
    stubR2(env);
    mocks.withUploadLimit.mockResolvedValue({ error: { message: 'daily limit' } });
    await expect(saveEmailFile('a.txt', '₦5', { contentType: 'text/plain', upsert: true })).rejects.toThrow('daily limit');
    expect(mocks.withUploadLimit).toHaveBeenCalledWith(store, 4, expect.any(Function));
    expect(requests).toHaveLength(0);
    expect(bucket.upload).not.toHaveBeenCalled();
  });
});

describe('with no R2 variables', () => {
  it('saves to the Supabase bucket and records the plain path', async () => {
    const options = { contentType: 'application/pdf', upsert: false };
    await expect(saveEmailFile('imp/msg/a.pdf', pdf, options)).resolves.toBe('imp/msg/a.pdf');
    expect(from).toHaveBeenCalledWith('email-imports');
    expect(bucket.upload).toHaveBeenCalledWith('imp/msg/a.pdf', pdf, options);
    expect(requests).toHaveLength(0);
  });

  it('throws when Supabase refuses the file', async () => {
    bucket.upload.mockResolvedValue({ error: { message: 'quota' } });
    await expect(saveEmailFile('a', 'x', { contentType: 'text/plain', upsert: true })).rejects.toThrow('quota');
  });

  it('throws when Supabase cannot read or delete a file', async () => {
    bucket.download.mockResolvedValue({ data: null, error: { message: 'gone' } });
    bucket.remove.mockResolvedValue({ error: { message: 'locked' } });
    await expect(readEmailFile('a')).rejects.toThrow('gone');
    await expect(removeEmailFiles(['a'])).rejects.toThrow('locked');
  });

  it('says why a file that is in R2 cannot be read', async () => {
    await expect(readEmailFile('r2:imp/a.pdf')).rejects.toThrow('EMAIL_FILES_R2_* variables are not set');
    expect(bucket.download).not.toHaveBeenCalled();
  });
});

describe('with R2 configured', () => {
  beforeEach(() => stubR2(R2));

  it('saves with a signed PUT, marks the path, and leaves Supabase alone', async () => {
    const saved = await saveEmailFile('imp/msg/a b+c.pdf', pdf, { contentType: 'application/pdf', upsert: false });

    expect(saved).toBe('r2:imp/msg/a b+c.pdf');
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(request.method).toBe('PUT');
    expect(request.url).toBe('https://acct.r2.example.com/mail/imp/msg/a%20b%2Bc.pdf');
    expect(request.headers.get('content-type')).toBe('application/pdf');
    expect(request.headers.get('authorization')).toContain('/auto/s3/aws4_request');
    expect(Buffer.from(await request.arrayBuffer())).toEqual(pdf);
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });

  it('stores text as UTF-8', async () => {
    await saveEmailFile('imp/content.html', '<p>₦60,000</p>', { contentType: 'text/html', upsert: true });
    expect(await requests[0].text()).toBe('<p>₦60,000</p>');
  });

  it('reads an R2 file back byte for byte', async () => {
    respond = () => new Response(new Uint8Array(pdf));
    await expect(readEmailFile('r2:imp/a.pdf')).resolves.toEqual(pdf);
    expect(requests[0].method).toBe('GET');
    expect(requests[0].url).toBe('https://acct.r2.example.com/mail/imp/a.pdf');
  });

  it('still reads a file stored before the switch from Supabase', async () => {
    await expect(readEmailFile('imp/old.pdf')).resolves.toEqual(pdf);
    expect(bucket.download).toHaveBeenCalledWith('imp/old.pdf');
    expect(requests).toHaveLength(0);
  });

  it('deletes each file from the store that holds it', async () => {
    respond = () => new Response(null, { status: 204 });
    await removeEmailFiles(['r2:imp/a', 'imp/b', 'r2:imp/c']);
    expect(bucket.remove).toHaveBeenCalledExactlyOnceWith(['imp/b']);
    expect(requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual([
      'DELETE /mail/imp/a',
      'DELETE /mail/imp/c',
    ]);
  });

  it('tries every delete before it reports a failure', async () => {
    respond = (r) => new Response(null, { status: r.url.endsWith('/a') ? 403 : 204 });
    await expect(removeEmailFiles(['r2:a', 'r2:b'])).rejects.toThrow('DELETE failed: 403');
    expect(requests).toHaveLength(2);
  });

  it('reports the status and code of a refused request, and nothing secret', async () => {
    respond = () =>
      new Response(`<Error><Code>AccessDenied</Code><Message>${SECRET}</Message></Error>`, { status: 403 });
    const message = await messageOf(() => saveEmailFile('imp/a', 'x', { contentType: 'text/plain', upsert: true }));
    expect(message).toBe('Cloudflare R2 PUT failed: 403 AccessDenied');
  });

  it('deletes the file after an unconfirmed save, so retries cannot pile up copies', async () => {
    respond = (r) => {
      if (r.method === 'PUT') throw new Error('connection lost');
      return new Response(null, { status: 204 });
    };
    await expect(saveEmailFile('imp/a', 'x', { contentType: 'text/plain', upsert: true })).rejects.toThrow('connection lost');
    expect(requests.map((r) => `${r.method} ${new URL(r.url).pathname}`)).toEqual(['PUT /mail/imp/a', 'DELETE /mail/imp/a']);
  });

  it('puts a time limit on every request', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(AbortSignal.abort(new Error('too slow')));
    respond = (r) => { r.signal.throwIfAborted(); return new Response(null); };
    await expect(readEmailFile('r2:a')).rejects.toThrow('too slow');
    expect(timeout).toHaveBeenCalledWith(15_000);
    timeout.mockRestore();
  });

  it('gives up after a few tries when R2 keeps failing', async () => {
    respond = () => new Response(null, { status: 503 });
    await expect(readEmailFile('r2:a')).rejects.toThrow('GET failed: 503');
    expect(requests).toHaveLength(3);
  });
});

describe('settings check', () => {
  it('accepts none and all', () => {
    expect(() => assertEmailFileStoreConfigured()).not.toThrow();
    stubR2(R2);
    expect(() => assertEmailFileStoreConfigured()).not.toThrow();
  });

  it('names only what is missing, never a value', async () => {
    stubR2({ ...R2, EMAIL_FILES_R2_BUCKET: ' ', EMAIL_FILES_R2_ACCESS_KEY_ID: '' });
    const message = await messageOf(async () => assertEmailFileStoreConfigured());
    expect(message).toMatch(/Missing: EMAIL_FILES_R2_BUCKET, EMAIL_FILES_R2_ACCESS_KEY_ID$/);
    expect(message).not.toContain('SENTINEL');
  });

  it('refuses a key with a line break in it, without repeating the key', async () => {
    stubR2({ ...R2, EMAIL_FILES_R2_ACCESS_KEY_ID: 'SENTINEL\nid' });
    const message = await messageOf(async () => assertEmailFileStoreConfigured());
    expect(message).toMatch(/line break: EMAIL_FILES_R2_ACCESS_KEY_ID$/);
  });

  it.each(['https://:SENTINEL@x.example.com', 'http://acct.example.com', 'SENTINEL-not-a-url', 'https://user:SENTINEL@x.example.com'])('refuses the endpoint %s without repeating it', async (endpoint) => {
    stubR2({ ...R2, EMAIL_FILES_R2_ENDPOINT: endpoint });
    expect(await messageOf(async () => assertEmailFileStoreConfigured())).toBe(
      'EMAIL_FILES_R2_ENDPOINT is not a valid https URL'
    );
  });
});
