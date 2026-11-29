import { App, normalizePath, TFile } from 'obsidian';
import { dirname } from '../core/path';
import { toArrayBuffer } from '../core/base64';
import type { FsApi, LocalFile } from '../sync/types';

/** Bridges Obsidian's Vault API (with adapter fallback for hidden files) to the sync engine. */
export class ObsidianFs implements FsApi {
  constructor(private readonly app: App) {}

  async list(): Promise<LocalFile[]> {
    return this.app.vault.getFiles().map((file) => ({
      path: file.path,
      size: file.stat.size,
      mtime: file.stat.mtime,
    }));
  }

  async stat(path: string): Promise<LocalFile | null> {
    const normalized = normalizePath(path);
    const file = this.app.vault.getAbstractFileByPath(normalized);
    if (file instanceof TFile) {
      return { path: normalized, size: file.stat.size, mtime: file.stat.mtime };
    }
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
    const file = this.app.vault.getAbstractFileByPath(normalized);
    if (file instanceof TFile) {
      return new Uint8Array(await this.app.vault.readBinary(file));
    }
    // Hidden paths (plugin state, backups) are not part of the vault index.
    const buffer = await this.app.vault.adapter.readBinary(normalized);
    return new Uint8Array(buffer);
  }

  async write(path: string, data: Uint8Array): Promise<LocalFile> {
    const normalized = normalizePath(path);
    await this.ensureDir(dirname(normalized));
    const buffer = toArrayBuffer(data);
    const existing = this.app.vault.getAbstractFileByPath(normalized);

    if (existing instanceof TFile) {
      await this.app.vault.modifyBinary(existing, buffer);
    } else if (existing) {
      throw new Error(`ファイルを作成できません（同名フォルダがあります）: ${normalized}`);
    } else {
      await this.app.vault.createBinary(normalized, buffer);
    }

    const stat = await this.app.vault.adapter.stat(normalized);
    return {
      path: normalized,
      size: data.byteLength,
      mtime: stat?.mtime ?? Date.now(),
    };
  }

  async remove(path: string): Promise<void> {
    const normalized = normalizePath(path);
    const file = this.app.vault.getAbstractFileByPath(normalized);
    if (file instanceof TFile) {
      await this.app.vault.delete(file, true);
      return;
    }
    if (await this.app.vault.adapter.exists(normalized)) {
      await this.app.vault.adapter.remove(normalized);
    }
  }

  async exists(path: string): Promise<boolean> {
    const normalized = normalizePath(path);
    if (this.app.vault.getAbstractFileByPath(normalized)) return true;
    return this.app.vault.adapter.exists(normalized);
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
