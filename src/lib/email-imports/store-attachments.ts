/**
 * Store inbound email attachments (#467), in the store chosen by email-file-store (#1502).
 *
 * Attachment names come from an email any outside sender controls, so they are
 * never used as storage paths. The object name is server-generated, the
 * original name is kept only as metadata, content must match an allowlisted
 * magic-byte signature, size is capped, and nothing is overwritten (no upsert).
 */

import { saveEmailFile } from '@/lib/email-imports/email-file-store';
import {
  MAX_EMAIL_ATTACHMENT_BYTES,
  SNIFFED_MIME,
  buildStoragePath,
  checkSizeCap,
  matchesAllowedType,
  sanitizeFilename,
  type SniffedType,
} from '@/lib/uploads';

export const ALLOWED_ATTACHMENT_TYPES: ReadonlyArray<SniffedType> = ['pdf', 'png', 'jpeg', 'xlsx'];

export interface InboundAttachment {
  id: string;
  filename: string;
  mimeType: string;
  data: Buffer;
}

export interface StoredAttachment {
  name: string;
  path: string;
  size: number;
  mimeType: string;
}

/**
 * `error` is set, and the rest left unstored, when a PDF could not be saved. Transactions are read
 * from PDFs, so the caller must not record the email without it. Other file types are never read
 * back, and Supabase's bucket refuses spreadsheets, so a failed save only skips them.
 */
export async function storeEmailAttachments(
  basePath: string,
  attachments: InboundAttachment[]
): Promise<{
  stored: StoredAttachment[];
  skipped: Array<{ name: string; reason: string }>;
  error: string | null;
}> {
  const stored: StoredAttachment[] = [];
  const skipped: Array<{ name: string; reason: string }> = [];

  for (const attachment of attachments) {
    // Keep a sanitized copy of the original name as display metadata only.
    const displayName = sanitizeFilename(attachment.filename);

    const sizeError = checkSizeCap(attachment.data.length, MAX_EMAIL_ATTACHMENT_BYTES, 'Attachment');
    if (sizeError) {
      skipped.push({ name: displayName, reason: sizeError });
      continue;
    }

    const sniffed = matchesAllowedType(attachment.data, ALLOWED_ATTACHMENT_TYPES);
    if (!sniffed) {
      skipped.push({ name: displayName, reason: 'Unsupported or unrecognised file content' });
      continue;
    }

    let path: string;
    try {
      path = buildStoragePath(`${basePath}/attachments`, attachment.filename);
    } catch (error) {
      skipped.push({
        name: displayName,
        reason: error instanceof Error ? error.message : 'Unsafe storage path',
      });
      continue;
    }

    // Trust the sniffed type, not the sender-declared MIME type.
    const contentType = SNIFFED_MIME[sniffed];
    try {
      const storedPath = await saveEmailFile(path, attachment.data, { contentType, upsert: false });
      stored.push({ name: displayName, path: storedPath, size: attachment.data.length, mimeType: contentType });
    } catch (error) {
      const reason = error instanceof Error ? error.message : 'Failed to store attachment';
      if (sniffed === 'pdf') return { stored, skipped, error: reason };
      skipped.push({ name: displayName, reason });
    }
  }

  return { stored, skipped, error: null };
}
