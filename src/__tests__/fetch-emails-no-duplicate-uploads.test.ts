import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { makeRecordingSupabase, type QueryResult } from '@/__tests__/helpers/recording-supabase';

/**
 * The scheduled fetch lists the same emails on every run. Uploading their files before checking
 * for an existing record stored 313,070 copies (4.4 GB) in under two weeks and got the whole
 * Supabase organization restricted. An already imported email must never reach storage.
 */

const mocks = vi.hoisted(() => ({
  createAdminClient: vi.fn(),
  listMessagesByCriteria: vi.fn(),
  getMessage: vi.fn(),
  getAttachment: vi.fn(),
  updateGmailSyncStatus: vi.fn(),
}));

vi.mock('@/lib/storage/upload-limits', () => ({
  withUploadLimit: (_store: string, _bytes: number, upload: () => unknown) => upload(),
}));
vi.mock('@/lib/supabase/server', () => ({
  createServerSupabaseClient: vi.fn(),
  createAdminClient: mocks.createAdminClient,
}));
vi.mock('@/actions/email-imports/process-email-import', () => ({ processEmailTransactions: vi.fn() }));
vi.mock('@/lib/email-imports/parse-email', () => ({ parseAllPendingEmails: vi.fn() }));
vi.mock('@/lib/email-imports/process-email-matching', () => ({ matchEmailTransactions: vi.fn() }));
vi.mock('@/lib/email-imports/gmail-sync-status', () => ({ updateGmailSyncStatus: mocks.updateGmailSyncStatus }));
vi.mock('@/lib/audit/logger', () => ({ logAudit: vi.fn() }));
vi.mock('@/lib/email-imports/gmail-client', () => ({
  getGmailClient: vi.fn(async () => ({})),
  listMessagesByCriteria: mocks.listMessagesByCriteria,
  getMessage: mocks.getMessage,
  getAttachment: mocks.getAttachment,
  extractEmailMetadata: vi.fn(() => ({
    subject: 'Credit Alert', from: 'alerts@bank.test', to: 'estate@x', date: new Date(), threadId: 't1',
  })),
  extractEmailBody: vi.fn(() => ({ text: null, html: '<p>Your account has been credited</p>' })),
  extractAttachments: vi.fn(() => [{ id: 'a1', filename: 'statement.pdf', mimeType: 'application/pdf' }]),
}));

import { runEmailFetch } from '@/lib/email-imports/fetch-emails';

const IMPORT_ID = '00000000-0000-4000-8000-000000000001';

function setup(results: Record<string, QueryResult>) {
  const calls: string[] = [];
  const client = makeRecordingSupabase({
    calls,
    user: null,
    results: { 'email_imports.insert': { data: { id: IMPORT_ID } }, ...results },
  });
  const uploaded: string[] = [];
  const upload = vi.fn(async (path: string) => {
    uploaded.push(path);
    return { error: null };
  });
  const remove = vi.fn(async (paths: string[]) => ({ data: paths, error: null }));
  const lookups: unknown[][] = [];
  const from = (table: string) => {
    const chain = client.from(table);
    chain.in = (...args: unknown[]) => {
      lookups.push([table, ...args]);
      return chain;
    };
    return chain;
  };
  mocks.createAdminClient.mockReturnValue({ ...client, from, storage: { from: () => ({ upload, remove }) } });
  return { calls, lookups, uploaded, upload, remove };
}

const R2_VARIABLES = ['ENDPOINT', 'BUCKET', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY'].map((n) => `EMAIL_FILES_R2_${n}`);

beforeEach(() => {
  vi.clearAllMocks();
  for (const name of R2_VARIABLES) vi.stubEnv(name, '');
  mocks.listMessagesByCriteria.mockResolvedValue({ messages: [{ id: 'old' }, { id: 'new' }] });
  mocks.getMessage.mockResolvedValue({});
  mocks.getAttachment.mockResolvedValue(Buffer.from('%PDF-1.4 test'));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('runEmailFetch never stores a second copy of an email', () => {
  it('skips an imported email before downloading or uploading it, and still stores a new one', async () => {
    const { lookups, uploaded, remove } = setup({ 'email_messages.select': { data: [{ gmail_message_id: 'old' }] } });

    const result = await runEmailFetch('cron');

    expect(result).toMatchObject({ success: true, emailsFetched: 1, emailsSkipped: 1, emailsErrored: 0 });
    expect(lookups).toEqual([['email_messages', 'gmail_message_id', ['old', 'new']]]);
    expect(mocks.getMessage.mock.calls.map(([, id]) => id)).toEqual(['new']);
    expect(uploaded).toHaveLength(2);
    expect(uploaded.every((path) => path.startsWith(`${IMPORT_ID}/new/`))).toBe(true);
    expect(remove).not.toHaveBeenCalled();
  });

  it('stores an email once when Gmail lists it twice in one response', async () => {
    mocks.listMessagesByCriteria.mockResolvedValue({ messages: [{ id: 'new' }, { id: 'new' }] });
    const { uploaded } = setup({});

    const result = await runEmailFetch('cron');

    expect(result).toMatchObject({ emailsFetched: 1, emailsSkipped: 1 });
    expect(uploaded).toHaveLength(2);
  });

  it('keeps the files when the database never answered, because the record may exist', async () => {
    mocks.listMessagesByCriteria.mockResolvedValue({ messages: [{ id: 'new' }] });
    const { remove } = setup({ 'email_messages.insert': { error: { code: '', message: 'fetch failed' } } });

    const result = await runEmailFetch('cron');

    expect(result.emailsErrored).toBe(1);
    expect(remove).not.toHaveBeenCalled();
  });

  it('fails the run without uploading when the check itself fails', async () => {
    const { upload } = setup({ 'email_messages.select': { error: { message: 'db down' } } });

    const result = await runEmailFetch('cron');

    expect(result.success).toBe(false);
    expect(result.error).toContain('db down');
    expect(upload).not.toHaveBeenCalled();
    expect(mocks.updateGmailSyncStatus).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
  });

  it.each([
    ['a concurrent run saved it first', { code: '23505', message: 'duplicate key' }, { emailsSkipped: 1, emailsErrored: 0 }],
    ['the database refused the record', { code: '23503', message: 'foreign key violation' }, { emailsSkipped: 0, emailsErrored: 1 }],
  ])('removes exactly the files it uploaded when %s', async (_name, error, counts) => {
    mocks.listMessagesByCriteria.mockResolvedValue({ messages: [{ id: 'new' }] });
    const { uploaded, remove } = setup({ 'email_messages.insert': { error } });

    const result = await runEmailFetch('cron');

    expect(result).toMatchObject({ emailsFetched: 0, ...counts });
    expect(uploaded).toHaveLength(2);
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove).toHaveBeenCalledWith(uploaded);
  });
});

/** A recorded email is never fetched again (above), so one saved without its files is lost (#1502). */
describe('runEmailFetch never records an email whose files were not stored', () => {
  const INSERT = 'write:email_messages.insert';

  it.each([
    ['text', 0, []],
    ['PDF', 1, ['content.html']],
  ])('leaves the email for the next run when its %s cannot be saved', async (_name, failAt, removed) => {
    const { calls, uploaded, upload, remove } = setup({});
    for (let i = 0; i < failAt; i++) upload.mockImplementationOnce(async (path) => { uploaded.push(path); return { error: null }; });
    upload.mockImplementationOnce(async () => ({ error: { message: 'storage down' } }) as never);

    const result = await runEmailFetch('cron');

    // The first email fails; the second is still stored and recorded.
    expect(result).toMatchObject({ success: true, emailsFetched: 1, emailsErrored: 1, emailsSkipped: 0 });
    expect(calls.filter((c) => c === INSERT)).toHaveLength(1);
    expect(mocks.updateGmailSyncStatus).toHaveBeenCalledWith(
      expect.objectContaining({ status: 'partial', message: expect.stringContaining('storage down') })
    );
    expect(remove.mock.calls.flatMap(([paths]) => paths)).toEqual(removed.map((f) => `${IMPORT_ID}/old/${f}`));
  });

  it('reports a failed run when no email could be stored, instead of a quiet mailbox', async () => {
    const { calls, upload } = setup({});
    upload.mockImplementation(async () => ({ error: { message: 'key revoked' } }) as never);

    const result = await runEmailFetch('cron');

    expect(result).toMatchObject({ success: false, emailsFetched: 0, emailsErrored: 2 });
    expect(result.error).toContain('key revoked');
    expect(calls).not.toContain(INSERT);
    expect(mocks.updateGmailSyncStatus).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ status: 'error', message: expect.stringContaining('key revoked') })
    );
  });

  it('stops before reading Gmail when the R2 settings are incomplete', async () => {
    vi.stubEnv('EMAIL_FILES_R2_BUCKET', 'mail');
    const { upload } = setup({});

    const result = await runEmailFetch('cron');

    expect(result.success).toBe(false);
    expect(result.error).toContain('EMAIL_FILES_R2_ENDPOINT');
    expect(mocks.listMessagesByCriteria).not.toHaveBeenCalled();
    expect(upload).not.toHaveBeenCalled();
    expect(mocks.updateGmailSyncStatus).toHaveBeenCalledWith(expect.objectContaining({ status: 'error' }));
  });

  it('puts every file in R2 when it is configured, and deletes them there when the record is refused', async () => {
    for (const name of R2_VARIABLES) vi.stubEnv(name, 'x');
    vi.stubEnv('EMAIL_FILES_R2_ENDPOINT', 'https://r2.example.com');
    const seen: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (request: Request) => {
      seen.push(`${request.method} ${new URL(request.url).pathname}`);
      return new Response(null, { status: 200 });
    }));
    mocks.listMessagesByCriteria.mockResolvedValue({ messages: [{ id: 'new' }] });
    const { upload, remove } = setup({ 'email_messages.insert': { error: { code: '23503', message: 'refused' } } });

    await runEmailFetch('cron');

    const put = seen.filter((s) => s.startsWith('PUT')).map((s) => s.slice(4));
    expect(put).toHaveLength(2);
    expect(put[0]).toBe(`/x/${IMPORT_ID}/new/content.html`);
    expect(seen.filter((s) => s.startsWith('DELETE')).map((s) => s.slice(7))).toEqual(put);
    expect(upload).not.toHaveBeenCalled();
    expect(remove).not.toHaveBeenCalled();
  });
});
