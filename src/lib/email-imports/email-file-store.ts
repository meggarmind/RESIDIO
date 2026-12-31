/**
 * Where the email import keeps email bodies and attachments (#1502).
 *
 * New files go to a private Cloudflare R2 bucket when the four EMAIL_FILES_R2_* variables are set,
 * otherwise to the Supabase bucket. The recorded path says which one holds the file: `r2:<key>` is
 * in R2, a path with no prefix is in Supabase. Reads and deletes follow the path, not the
 * configuration, so files stored before the switch keep working.
 *
 * The errors raised here never repeat a setting's value or a response body: they end up in logs and
 * on the import record.
 */

import { AwsClient } from 'aws4fetch';
import { createAdminClient } from '@/lib/supabase/server';
import { withUploadLimit } from '@/lib/storage/upload-limits';

const SUPABASE_BUCKET = 'email-imports';
const R2_PATH_PREFIX = 'r2:';
const R2_TIMEOUT_MS = 15_000;

const R2_VARIABLES = [
  'EMAIL_FILES_R2_ENDPOINT',
  'EMAIL_FILES_R2_BUCKET',
  'EMAIL_FILES_R2_ACCESS_KEY_ID',
  'EMAIL_FILES_R2_SECRET_ACCESS_KEY',
] as const;

interface R2Config {
  bucketUrl: string;
  accessKeyId: string;
  secretAccessKey: string;
}

/** Null when no variable is set (use Supabase). Throws when the settings are incomplete or invalid. */
function readR2Config(): R2Config | null {
  const [endpoint, bucket, accessKeyId, secretAccessKey] = R2_VARIABLES.map((name) => (process.env[name] || '').trim());
  const values = [endpoint, bucket, accessKeyId, secretAccessKey];
  if (values.every((value) => !value)) return null;

  const missing = R2_VARIABLES.filter((_, i) => !values[i]);
  if (missing.length > 0) {
    throw new Error(`Email file storage is not fully configured. Missing: ${missing.join(', ')}`);
  }
  // A line break pasted into a key makes the signing error print the key
  const malformed = R2_VARIABLES.filter((_, i) => /\s/.test(values[i]));
  if (malformed.length > 0) {
    throw new Error(`Email file storage settings contain a space or line break: ${malformed.join(', ')}`);
  }
  if (!URL.canParse(endpoint) || new URL(endpoint).protocol !== 'https:' || endpoint.includes('@')) {
    throw new Error('EMAIL_FILES_R2_ENDPOINT is not a valid https URL');
  }

  return { bucketUrl: `${endpoint.replace(/\/+$/, '')}/${encodeURIComponent(bucket)}`, accessKeyId, secretAccessKey };
}

/** Call before a run reads any mail, so incomplete settings stop it instead of failing each email. */
export function assertEmailFileStoreConfigured(): void {
  readR2Config();
}

async function r2Request(
  config: R2Config,
  method: 'GET' | 'PUT' | 'DELETE',
  key: string,
  init: { body?: Uint8Array<ArrayBuffer>; headers?: Record<string, string> } = {}
): Promise<Response> {
  const client = new AwsClient({
    accessKeyId: config.accessKeyId,
    secretAccessKey: config.secretAccessKey,
    service: 's3',
    region: 'auto',
    retries: 2,
  });
  const path = key.split('/').map(encodeURIComponent).join('/');
  const response = await client.fetch(`${config.bucketUrl}/${path}`, {
    ...init,
    method,
    signal: AbortSignal.timeout(R2_TIMEOUT_MS),
  });

  if (!response.ok) {
    const code = /<Code>([A-Za-z0-9]+)<\/Code>/.exec(await response.text())?.[1];
    throw new Error(`Cloudflare R2 ${method} failed: ${response.status}${code ? ` ${code}` : ''}`);
  }
  return response;
}

/** Stores one file and returns the path to record. Throws when the file was not stored. */
export async function saveEmailFile(
  path: string,
  body: string | Buffer,
  options: { contentType: string; upsert: boolean }
): Promise<string> {
  const r2 = readR2Config();
  const size = Buffer.byteLength(body);
  if (r2) {
    // R2 always overwrites. Callers build a new path for every stored email, so nothing is replaced.
    const { error } = await withUploadLimit('r2', size, async () => {
      try {
        await r2Request(r2, 'PUT', path, {
          body: new Uint8Array(Buffer.from(body)),
          headers: { 'Content-Type': options.contentType },
        });
        return { error: null };
      } catch (error) {
        // R2 may have stored the file and lost the reply. The next run saves under a new path, so
        // a file left here would never be found again, and each retry would add another.
        await r2Request(r2, 'DELETE', path).catch(() => undefined);
        throw error;
      }
    });
    if (error) throw new Error(error.message);
    return `${R2_PATH_PREFIX}${path}`;
  }

  const adminClient = await createAdminClient();
  const { error } = await withUploadLimit('supabase', size, () =>
    adminClient.storage.from(SUPABASE_BUCKET).upload(path, body, options)
  );
  if (error) throw new Error(error.message);
  return path;
}

/** Reads a file by its recorded path. */
export async function readEmailFile(storedPath: string): Promise<Buffer> {
  if (storedPath.startsWith(R2_PATH_PREFIX)) {
    const response = await r2Request(requireR2Config(), 'GET', storedPath.slice(R2_PATH_PREFIX.length));
    return Buffer.from(await response.arrayBuffer());
  }

  const adminClient = await createAdminClient();
  const { data, error } = await adminClient.storage.from(SUPABASE_BUCKET).download(storedPath);
  if (error || !data) throw new Error(error?.message || 'File not found');
  return Buffer.from(await data.arrayBuffer());
}

/** Deletes files by their recorded paths. Tries every file, then throws if any delete failed. */
export async function removeEmailFiles(storedPaths: string[]): Promise<void> {
  const r2Keys = storedPaths.filter((p) => p.startsWith(R2_PATH_PREFIX)).map((p) => p.slice(R2_PATH_PREFIX.length));
  const supabasePaths = storedPaths.filter((p) => !p.startsWith(R2_PATH_PREFIX));
  const failures: string[] = [];

  if (supabasePaths.length > 0) {
    const adminClient = await createAdminClient();
    const { error } = await adminClient.storage.from(SUPABASE_BUCKET).remove(supabasePaths);
    if (error) failures.push(error.message);
  }

  for (const key of r2Keys) {
    try {
      await r2Request(requireR2Config(), 'DELETE', key);
    } catch (error) {
      failures.push(error instanceof Error ? error.message : 'Unknown error');
    }
  }

  if (failures.length > 0) throw new Error(`Failed to delete email files: ${failures.join('; ')}`);
}

function requireR2Config(): R2Config {
  const config = readR2Config();
  if (!config) throw new Error('This file is in Cloudflare R2, but the EMAIL_FILES_R2_* variables are not set');
  return config;
}
