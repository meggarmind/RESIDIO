import { beforeEach, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ maybeSingle: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({
  createAdminClient: () => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: mocks.maybeSingle }) }) }) }),
}));

import { getActiveGmailAddress } from '@/lib/email-imports/gmail-client';

beforeEach(() => vi.clearAllMocks());

it('returns the address, or null when no connection is stored', async () => {
  mocks.maybeSingle.mockResolvedValue({ data: { email_address: 'a@b.c' }, error: null });
  await expect(getActiveGmailAddress()).resolves.toBe('a@b.c');
  mocks.maybeSingle.mockResolvedValue({ data: null, error: null });
  await expect(getActiveGmailAddress()).resolves.toBeNull();
});

it('throws when the database refuses, instead of saying Gmail is not connected', async () => {
  mocks.maybeSingle.mockResolvedValue({ data: null, error: { message: 'exceed_storage_size_quota' } });
  await expect(getActiveGmailAddress()).rejects.toThrow('exceed_storage_size_quota');
});
