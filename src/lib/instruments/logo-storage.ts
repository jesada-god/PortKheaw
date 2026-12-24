import type { SupabaseClient } from '@supabase/supabase-js';
import type { LogoStorage } from './logo-files';

/** Private: readers get logos from our own route, never from the bucket. */
export const LOGO_BUCKET = 'instrument-logos';

interface StorageFailure { message: string; status?: number; statusCode?: string; originalError?: unknown }

function statusOf(error: StorageFailure): number {
  const original = error.originalError as { status?: number } | undefined;
  // `statusCode` is sometimes the number as text and sometimes a word.
  return [error.statusCode, error.status, original?.status]
    .map(Number).find((status) => status > 0) ?? 0;
}

/** Storage answers a missing object with 404, or with 400 on older versions. */
function isMissing(error: StorageFailure): boolean {
  const status = statusOf(error);
  return status === 404 || (status === 400 && /not.?found|^\{\}$|^$/i.test(error.message));
}

function isDuplicate(error: StorageFailure): boolean {
  return statusOf(error) === 409 || /already exists|duplicate/i.test(error.message);
}

export function createSupabaseLogoStorage(client: SupabaseClient): LogoStorage {
  const bucket = client.storage.from(LOGO_BUCKET);

  async function upload(
    path: string, bytes: Uint8Array, contentType: string, upsert: boolean,
  ): Promise<StorageFailure | null> {
    // State and locks change; only the versioned picture may be cached upstream.
    const cacheControl = path.endsWith('.webp') ? '31536000' : '0';
    const attempt = () => bucket.upload(path, bytes, { contentType, upsert, cacheControl });
    const first = (await attempt()).error as StorageFailure | null;
    if (!first || !/bucket not found/i.test(first.message)) return first;
    // First logo ever stored in this project: make the private bucket, once.
    const created = await client.storage.createBucket(LOGO_BUCKET, { public: false });
    if (created.error && !isDuplicate(created.error as StorageFailure)) {
      return created.error as StorageFailure;
    }
    return (await attempt()).error as StorageFailure | null;
  }

  return {
    async read(path) {
      const { data, error } = await bucket.download(
        path,
        // State changes in place, so it must never come from a CDN's copy.
        path.endsWith('.webp') ? undefined : { cacheNonce: String(Date.now()) },
      );
      if (error) {
        if (isMissing(error as StorageFailure)) return null;
        throw new Error(`logo storage read failed: ${error.message}`);
      }
      return new Uint8Array(await data.arrayBuffer());
    },
    async write(path, bytes, contentType) {
      const error = await upload(path, bytes, contentType, true);
      if (error) throw new Error(`logo storage write failed: ${error.message}`);
    },
    async create(path) {
      const error = await upload(path, new TextEncoder().encode('{}'), 'application/json', false);
      if (!error) return true;
      if (isDuplicate(error)) return false;
      throw new Error(`logo storage lock failed: ${error.message}`);
    },
    async remove(paths) {
      const { error } = await bucket.remove(paths);
      if (error) throw new Error(`logo storage remove failed: ${error.message}`);
    },
  };
}
