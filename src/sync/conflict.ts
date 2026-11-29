import { buildConflictPath } from '../core/path';
import type { FsApi } from './types';

const MAX_ATTEMPTS = 50;

/** Write `data` to a uniquely named "*.conflict-<device>-<timestamp>" file. */
export async function writeConflictCopy(
  fs: FsApi,
  path: string,
  data: Uint8Array,
  deviceName: string,
  now: number,
): Promise<string> {
  let candidate = buildConflictPath(path, deviceName, now);
  let attempt = 2;
  while (await fs.exists(candidate)) {
    if (attempt > MAX_ATTEMPTS) {
      throw new Error(`競合ファイル名を決定できませんでした: ${path}`);
    }
    candidate = buildConflictPath(path, deviceName, now, attempt++);
  }
  await fs.write(candidate, data);
  return candidate;
}
