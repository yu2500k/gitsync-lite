import { App, normalizePath } from 'obsidian';
import { dirname } from '../core/path';
import { toArrayBuffer } from '../core/base64';
import type { FsApi, LocalFile } from '../sync/types';

/**
 * File system view over `.obsidian`, used only for config sync. The Vault API
 * does not expose dot folders, so this adapter-based implementation is required.
 */
export class ConfigFs implements FsApi {
  constructor(
    private readonly app: App,
    private readonly isIncluded: (path: string) => boolean,
  ) {}

  async list(): Promise<LocalFile[]> {
    const files: LocalFile[] = [];
    const root = '.obsidian';
    if (!(await this.app.vault.adapter.exists(root))) return files;

    const walk = async (dir: string): Promise<void> => {
      const listing = await this.app.vault.adapter.list(dir);
      for (const folder of listing.folders) {
        await walk(folder);
      }
      for (const entry of listing.files) {
        const path = normalizePath(entry);
        if (!this.isIncluded(path)) continue;
        const stat = await this.app.vault.adapter.stat(path);
        if (!stat || stat.type !== 'file') continue;
        files.push({
          path,
          size: stat.size ?? 0,
          mtime: stat.mtime ?? 0,
        });
      }
    };

    await walk(root);
    return files;
  }

  async stat(path: string): Promise<LocalFile | null> {
    const normalized = normalizePath(path);
    if (!this.isIncluded(normalized)) return null;
    const stat = await this.app.vault.adapter.stat(normalized);
    if (!stat || stat.type !== 'file') return null;
    return {
      path: normalized,
      size: stat.size ?? 0,
      mtime: stat.mtime ?? 0,
    };
  }

  async read(path: string): Promise<Uint8Array> {
    const normalized = normalizePath(path);
    const buffer = await this.app.vault.adapter.readBinary(normalized);
    return new Uint8Array(buffer);
  }

  async write(path: string, data: Uint8Array): Promise<LocalFile> {
    const normalized = normalizePath(path);
    await this.ensureDir(dirname(normalized));
    await this.app.vault.adapter.writeBinary(normalized, toArrayBuffer(data));
    const stat = await this.app.vault.adapter.stat(normalized);
    return {
      path: normalized,
      size: data.byteLength,
      mtime: stat?.mtime ?? Date.now(),
    };
  }

  async remove(path: string): Promise<void> {
    const normalized = normalizePath(path);
    if (await this.app.vault.adapter.exists(normalized)) {
      await this.app.vault.adapter.remove(normalized);
    }
  }

  async exists(path: string): Promise<boolean> {
    return this.app.vault.adapter.exists(normalizePath(path));
  }

  private async ensureDir(dir: string): Promise<void> {
    if (!dir) return;
    let current = '';
    for (const part of dir.split('/')) {
      current = current ? `${current}/${part}` : part;
      const stat = await this.app.vault.adapter.stat(current);
      if (!stat) {
        await this.app.vault.adapter.mkdir(current);
      } else if (stat.type !== 'folder') {
        throw new Error(`フォルダを作成できません（同名ファイルがあります）: ${current}`);
      }
    }
  }
}
