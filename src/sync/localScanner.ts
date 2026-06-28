import SparkMD5 from "spark-md5";
import { LocalEntry } from "./types";
import { IgnoreFilter } from "../ignore";

export interface VaultAdapterLike {
  list(path: string): Promise<{ files: string[]; folders: string[] }>;
  readBinary(path: string): Promise<ArrayBuffer>;
  stat(path: string): Promise<{ mtime: number; size: number } | null>;
}

export function md5Of(data: ArrayBuffer): string {
  return SparkMD5.ArrayBuffer.hash(data);
}

export async function scanLocal(adapter: VaultAdapterLike, ignore: IgnoreFilter): Promise<Map<string, LocalEntry>> {
  const out = new Map<string, LocalEntry>();
  await walk("");
  return out;

  async function walk(dir: string) {
    const { files, folders } = await adapter.list(dir);
    for (const file of files) {
      if (ignore.shouldIgnore(file)) continue;
      const data = await adapter.readBinary(file);
      const st = await adapter.stat(file);
      out.set(file, { path: file, md5: md5Of(data), mtime: st?.mtime ?? 0, size: st?.size ?? data.byteLength });
    }
    for (const folder of folders) {
      if (ignore.shouldIgnore(folder)) continue;
      await walk(folder);
    }
  }
}
