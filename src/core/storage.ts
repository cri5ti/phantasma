// What the project folder takes on disk, by phantasma's own types (server/storageApi.ts makes it, Settings → Storage shows it).

/** a folder inside a type, e.g. `footage/audio` or `.git/annex` */
export interface StoragePart { label: string; bytes: number; files: number; /** phantasma rebuilds it when it is gone */ cache: boolean }
export interface StorageType { id: string; label: string; hint: string; bytes: number; files: number; cacheBytes: number; parts: StoragePart[] }
export interface StorageFile { path: string; bytes: number; type: string; mtime: number }
export interface Storage {
  at: number;
  /** how long the scan took */
  ms: number;
  bytes: number;
  files: number;
  cacheBytes: number;
  disk: { free: number; size: number } | null;
  /** only the types that have files, biggest first */
  types: StorageType[];
  /** the biggest files, biggest first */
  top: StorageFile[];
}

/** sizes as Finder shows them (powers of 1000) */
export const bytesLabel = (n: number) =>
  n < 1e3 ? `${n} B` : n < 1e6 ? `${Math.round(n / 1e3)} KB` : n < 1e9 ? `${(n / 1e6).toFixed(n < 1e8 ? 1 : 0)} MB` : `${(n / 1e9).toFixed(n < 1e10 ? 2 : 1)} GB`;
