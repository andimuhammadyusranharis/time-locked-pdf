import { promises as fs } from "node:fs";
import path from "node:path";
import { getStorageDir } from "./env";

/** Abstract storage so a MinIO / S3 / R2 adapter can be swapped in later (Phase 2). */
export interface StorageAdapter {
  save(fileUuid: string, data: Buffer): Promise<void>;
  read(fileUuid: string): Promise<Buffer>;
  delete(fileUuid: string): Promise<void>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export class LocalFileStorage implements StorageAdapter {
  constructor(private readonly dir: string) {}

  private filePath(fileUuid: string): string {
    if (!UUID_RE.test(fileUuid)) throw new Error("Invalid file id");
    return path.join(this.dir, `${fileUuid}.pdf`);
  }

  async save(fileUuid: string, data: Buffer) {
    await fs.mkdir(this.dir, { recursive: true });
    await fs.writeFile(this.filePath(fileUuid), data, { flag: "wx", mode: 0o600 });
  }

  async read(fileUuid: string) {
    return fs.readFile(this.filePath(fileUuid));
  }

  async delete(fileUuid: string) {
    try {
      await fs.unlink(this.filePath(fileUuid));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
    }
  }
}

let instance: StorageAdapter | null = null;
export function getStorage(): StorageAdapter {
  if (!instance) instance = new LocalFileStorage(getStorageDir());
  return instance;
}
