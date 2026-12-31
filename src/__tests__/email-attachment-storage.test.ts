import { beforeEach, describe, expect, it, vi } from 'vitest';

const upload = vi.hoisted(() => vi.fn());
vi.mock('@/lib/email-imports/email-file-store', () => ({ saveEmailFile: upload }));

import { storeEmailAttachments } from '@/lib/email-imports/store-attachments';

beforeEach(() => {
  upload.mockReset();
  upload.mockImplementation(async (path: string) => `r2:${path}`);
});

const pdf = Buffer.from('%PDF-1.7 hello');
const att = (filename: string, data: Buffer, mimeType = 'application/pdf') => ({
  id: 'a1',
  filename,
  mimeType,
  data,
});

describe('storeEmailAttachments', () => {
  it('never uses the sender filename as a path segment', async () => {
    const { stored } = await storeEmailAttachments('imp/msg', [
      att('../../other-import/x/attachments/victim.pdf', pdf),
    ]);

    const path = upload.mock.calls[0][0] as string;
    expect(path.startsWith('imp/msg/attachments/')).toBe(true);
    expect(path.split('/')).toHaveLength(4);
    expect(path).not.toContain('..');
    expect(path).not.toContain('other-import');
    expect(stored[0].path).toBe(`r2:${path}`); // what the store returned, so it can be read back
    expect(stored[0].name).toBe('victim.pdf');
  });

  it('does not upsert, so an existing object is never overwritten', async () => {
    await storeEmailAttachments('imp/msg', [att('a.pdf', pdf)]);
    expect(upload.mock.calls[0][2].upsert).toBe(false);
  });

  it('gives two same-named attachments distinct objects', async () => {
    await storeEmailAttachments('imp/msg', [att('a.pdf', pdf), att('a.pdf', pdf)]);
    expect(upload.mock.calls[0][0]).not.toBe(upload.mock.calls[1][0]);
  });

  it('skips oversized attachments without uploading', async () => {
    const big = Buffer.concat([pdf, Buffer.alloc(10 * 1024 * 1024)]);
    const { stored, skipped } = await storeEmailAttachments('imp/msg', [att('big.pdf', big)]);
    expect(upload).not.toHaveBeenCalled();
    expect(stored).toHaveLength(0);
    expect(skipped[0].reason).toMatch(/exceeds/);
  });

  it('skips a file declared as PDF whose bytes are not a PDF', async () => {
    const { skipped } = await storeEmailAttachments('imp/msg', [
      att('invoice.pdf', Buffer.from('<html><script>alert(1)</script>')),
    ]);
    expect(upload).not.toHaveBeenCalled();
    expect(skipped).toHaveLength(1);
  });

  it('stores the sniffed content type, not the declared one', async () => {
    const { stored } = await storeEmailAttachments('imp/msg', [
      att('a.pdf', pdf, 'text/html'),
    ]);
    expect(upload.mock.calls[0][2].contentType).toBe('application/pdf');
    expect(stored[0].mimeType).toBe('application/pdf');
  });

  it('reports a PDF that could not be saved, with what was stored before it', async () => {
    upload.mockImplementationOnce(async (path: string) => path).mockRejectedValueOnce(new Error('boom'));
    const { stored, skipped, error } = await storeEmailAttachments('imp/msg', [
      att('a.pdf', pdf),
      att('b.pdf', pdf),
      att('c.pdf', pdf),
    ]);
    expect(error).toBe('boom');
    expect(stored.map((s) => s.name)).toEqual(['a.pdf']);
    expect(skipped).toHaveLength(0);
    expect(upload).toHaveBeenCalledTimes(2);
  });

  it('only skips a file that is never read back, so a refused logo cannot hold up a bank alert', async () => {
    upload.mockRejectedValueOnce(new Error('mime type not supported'));
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
    const { stored, skipped, error } = await storeEmailAttachments('imp/msg', [
      att('logo.png', png, 'image/png'),
      att('a.pdf', pdf),
    ]);
    expect(error).toBeNull();
    expect(skipped).toEqual([{ name: 'logo.png', reason: 'mime type not supported' }]);
    expect(stored.map((s) => s.name)).toEqual(['a.pdf']);
  });

  it('rejects a traversal base path', async () => {
    const { skipped } = await storeEmailAttachments('imp/../msg', [att('a.pdf', pdf)]);
    expect(upload).not.toHaveBeenCalled();
    expect(skipped).toHaveLength(1);
  });
});
