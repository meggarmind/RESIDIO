/**
 * Every file the app stores goes through `withUploadLimit` (#1511), so a job that loops is stopped
 * within a day instead of filling the free plan and getting Prod and Stage blocked (#1500).
 *
 * The limits are per environment. Supabase Free allows 1 GB of files for Prod and Stage together,
 * so each may hold 400 MB. Cloudflare R2 allows 10 GB for the whole account and has no total here:
 * scripts/quota-watch.mjs watches it. See docs/deployment/hosting-plan.md, "Free-plan limits".
 *
 * If the count cannot be read, the upload is refused: not knowing is how #1500 went unnoticed.
 */

import { createAdminClient } from '@/lib/supabase/server';

export type UploadStore = 'supabase' | 'r2';

const MB = 1_000_000;

export const UPLOAD_LIMITS: Record<UploadStore, { filesPerDay: number; bytesPerDay: number; totalBytes: number | null }> = {
  supabase: { filesPerDay: 1000, bytesPerDay: 200 * MB, totalBytes: 400 * MB },
  r2: { filesPerDay: 1000, bytesPerDay: 200 * MB, totalBytes: null },
};

const REFUSED: Record<string, string> = {
  daily: 'The daily limit for stored files is reached. Try again tomorrow.',
  total: 'File storage is full. Delete files that are no longer needed, then try again.',
};

type UploadError = { message: string };

// The generated types do not know these functions until db:types is rerun after the migration.
type LimitClient = {
  rpc(
    fn: 'reserve_storage_upload' | 'release_storage_upload',
    args: Record<string, unknown>
  ): PromiseLike<{ data: unknown; error: UploadError | null }>;
};

/**
 * Runs `upload` when the store has room for `bytes`. The result has the shape of a Supabase
 * storage call, so a refusal reaches the caller as an ordinary upload error.
 */
export async function withUploadLimit(
  store: UploadStore,
  bytes: number,
  upload: () => PromiseLike<{ error: UploadError | null }>
): Promise<{ error: UploadError | null }> {
  const client = createAdminClient() as unknown as LimitClient;
  const limits = UPLOAD_LIMITS[store];
  const { data: verdict, error } = await client.rpc('reserve_storage_upload', {
    p_store: store,
    p_bytes: bytes,
    p_max_daily_files: limits.filesPerDay,
    p_max_daily_bytes: limits.bytesPerDay,
    p_max_total_bytes: limits.totalBytes,
  });
  if (error || verdict !== 'ok') {
    console.error('[UploadLimit] Upload refused:', { store, bytes, verdict, error: error?.message });
    return { error: { message: REFUSED[String(verdict)] ?? 'The file storage limit could not be checked. Try again later.' } };
  }

  let result: { error: UploadError | null };
  try {
    result = await upload();
  } catch (uploadError) {
    await release(client, store, bytes);
    throw uploadError;
  }
  if (result.error) await release(client, store, bytes);
  return { error: result.error };
}

/** A reservation that cannot be given back only makes the count too high, so it is logged. */
async function release(client: LimitClient, store: UploadStore, bytes: number): Promise<void> {
  try {
    const { error } = await client.rpc('release_storage_upload', { p_store: store, p_bytes: bytes });
    if (error) throw new Error(error.message);
  } catch (error) {
    console.error('[UploadLimit] Failed to give back a reservation:', { store, bytes, error });
  }
}
