export type JournalKind = 'pull' | 'push' | 'conflict' | 'error' | 'info';

export interface JournalEntry {
  time: number;
  kind: JournalKind;
  message: string;
}

export interface FileState {
  /** Git blob sha of the synced content. */
  sha: string;
  size: number;
  mtime: number;
}

export interface SyncState {
  version: number;
  lastSync: number;
  commit: string | null;
  files: Record<string, FileState>;
  journal: JournalEntry[];
}

export interface LocalFile {
  path: string;
  size: number;
  mtime: number;
}

/** Minimal filesystem surface the sync engines depend on. */
export interface FsApi {
  list(): Promise<LocalFile[]>;
  stat(path: string): Promise<LocalFile | null>;
  read(path: string): Promise<Uint8Array>;
  /** Writes the file and returns its stat afterwards. */
  write(path: string, data: Uint8Array): Promise<LocalFile>;
  remove(path: string): Promise<void>;
  exists(path: string): Promise<boolean>;
}

export type Logger = (kind: JournalKind, message: string) => void;

export function sameStat(file: LocalFile, state: FileState): boolean {
  return file.size === state.size && Math.abs(file.mtime - state.mtime) <= 1;
}
