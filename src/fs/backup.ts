import type { DataAdapter } from 'obsidian';
import { dirname, normalizePath } from '../core/path';
import { toArrayBuffer } from '../core/base64';

/**
 * Keeps a copy of overwritten/deleted files inside the plugin folder so a bad
 * sync can always be inspected. The folder is inside `.obsidian`, so it is
 * never uploaded.
 */
export class BackupStore {
  constructor(
    private readonly adapter: DataAdapter,
    private readonly root: string,
  ) {}

  async save(path: string, data: Uint8Array, stamp: number): Promise<void> {
    const folder = `${this.root}/${formatStamp(stamp)}`;
    const target = normalizePath(`${folder}/${path}`);
    await this.ensureDir(dirname(target));
    await this.adapter.writeBinary(target, toArrayBuffer(data));
  }

  private async ensureDir(dir: string): Promise<void> {
    if (!dir) return;
    let current = '';
    for (const part of dir.split('/')) {
      current = current ? `${current}/${part}` : part;
      const stat = await this.adapter.stat(current);
      if (!stat) await this.adapter.mkdir(current);
    }
  }
}

function formatStamp(timestamp: number): string {
  const date = new Date(timestamp);
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(
    date.getHours(),
  )}${pad(date.getMinutes())}${pad(date.getSeconds())}-${String(
    date.getMilliseconds(),
  ).padStart(3, '0')}`;
}
