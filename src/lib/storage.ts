import { createCipheriv, createDecipheriv, createHash, createHmac, hkdfSync, randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { prisma } from "./db";
import { getSessionSecret, getStorageBackend, getStorageDir, getStorageEncryptionKey } from "./env";

/** Abstract storage supporting Local FS, Serverless Postgres (`StoredFile`), and S3 / Cloudflare R2. */
export interface StorageAdapter {
  save(fileUuid: string, data: Buffer): Promise<void>;
  read(fileUuid: string): Promise<Buffer>;
  delete(fileUuid: string): Promise<void>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const GCM_IV_BYTES = 12;
const GCM_TAG_BYTES = 16;

function assertUuid(fileUuid: string): void {
  if (!UUID_RE.test(fileUuid)) throw new Error("Invalid file id");
}

/** Derive a 256-bit AES key via HKDF-SHA256 from `secret`. */
export function deriveStorageKey(secret: string): Buffer {
  return Buffer.from(hkdfSync("sha256", secret, "", "tlp-pdf-storage-aes256gcm-v1", 32));
}

export interface EncryptedParts {
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
}

/** Encrypt PDF bytes at rest using AES-256-GCM. */
export function encryptPdfParts(plain: Buffer, key: Buffer): EncryptedParts {
  const iv = randomBytes(GCM_IV_BYTES);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plain), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return { ciphertext, iv, authTag };
}

/** Decrypt and authenticate AES-256-GCM PDF bytes. Throws if tampered or wrong key. */
export function decryptPdfParts(parts: EncryptedParts, key: Buffer): Buffer {
  const decipher = createDecipheriv("aes-256-gcm", key, parts.iv);
  decipher.setAuthTag(parts.authTag);
  return Buffer.concat([decipher.update(parts.ciphertext), decipher.final()]);
}

/** Pack `[12B iv][16B authTag][ciphertext]` into a single object buffer for S3/R2 storage. */
export function packEncryptedEnvelope(plain: Buffer, key: Buffer): Buffer {
  const { iv, authTag, ciphertext } = encryptPdfParts(plain, key);
  return Buffer.concat([iv, authTag, ciphertext]);
}

export function unpackEncryptedEnvelope(envelope: Buffer, key: Buffer): Buffer {
  if (envelope.length < GCM_IV_BYTES + GCM_TAG_BYTES) {
    throw new Error("Encrypted object is truncated");
  }
  const iv = envelope.subarray(0, GCM_IV_BYTES);
  const authTag = envelope.subarray(GCM_IV_BYTES, GCM_IV_BYTES + GCM_TAG_BYTES);
  const ciphertext = envelope.subarray(GCM_IV_BYTES + GCM_TAG_BYTES);
  return decryptPdfParts({ iv, authTag, ciphertext }, key);
}

/** Local filesystem adapter (`./storage/uploads/`, strictly outside `public/`). */
export class LocalFileStorage implements StorageAdapter {
  constructor(private readonly dir: string) {}

  private filePath(fileUuid: string): string {
    assertUuid(fileUuid);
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

export interface StoredFileRepo {
  create(args: {
    data: {
      fileUuid: string;
      ciphertext: Uint8Array<ArrayBuffer>;
      iv: Uint8Array<ArrayBuffer>;
      authTag: Uint8Array<ArrayBuffer>;
    };
  }): Promise<unknown>;
  findUnique(args: { where: { fileUuid: string } }): Promise<{
    ciphertext: Uint8Array;
    iv: Uint8Array;
    authTag: Uint8Array;
  } | null>;
  deleteMany(args: { where: { fileUuid: string } }): Promise<unknown>;
}

/**
 * Serverless PostgreSQL storage adapter (`StoredFile` table) with AES-256-GCM encryption at rest.
 * Works out-of-the-box on Vercel + Neon/Supabase Postgres without requiring an external S3 account.
 */
export class DatabaseFileStorage implements StorageAdapter {
  constructor(
    private readonly getKey: () => Buffer,
    private readonly repo: StoredFileRepo = prisma.storedFile,
  ) {}

  async save(fileUuid: string, data: Buffer): Promise<void> {
    assertUuid(fileUuid);
    const { ciphertext, iv, authTag } = encryptPdfParts(data, this.getKey());
    await this.repo.create({
      data: {
        fileUuid,
        ciphertext: new Uint8Array(ciphertext),
        iv: new Uint8Array(iv),
        authTag: new Uint8Array(authTag),
      },
    });
  }

  async read(fileUuid: string): Promise<Buffer> {
    assertUuid(fileUuid);
    const row = await this.repo.findUnique({ where: { fileUuid } });
    if (!row) throw new Error(`Stored PDF not found: ${fileUuid}`);
    return decryptPdfParts(
      {
        ciphertext: Buffer.from(row.ciphertext),
        iv: Buffer.from(row.iv),
        authTag: Buffer.from(row.authTag),
      },
      this.getKey(),
    );
  }

  async delete(fileUuid: string): Promise<void> {
    assertUuid(fileUuid);
    await this.repo.deleteMany({ where: { fileUuid } });
  }
}

export interface S3Config {
  endpoint: string; // e.g. https://<account>.r2.cloudflarestorage.com or https://s3.us-east-1.amazonaws.com
  region: string; // e.g. "auto" for Cloudflare R2 or "us-east-1"
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
}

function sha256HexBuf(data: Buffer | string): string {
  return createHash("sha256").update(data).digest("hex");
}

function hmacSha256(key: Buffer | string, data: string): Buffer {
  return createHmac("sha256", key).update(data).digest();
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

/**
 * Dependency-free S3 / Cloudflare R2 / Supabase S3 / MinIO adapter using AWS Signature V4
 * and client-side AES-256-GCM encryption before upload.
 */
export class S3FileStorage implements StorageAdapter {
  constructor(
    private readonly cfg: S3Config,
    private readonly getKey: () => Buffer,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  private signedRequest(method: "PUT" | "GET" | "DELETE", objectKey: string, body?: Buffer) {
    const base = this.cfg.endpoint.replace(/\/+$/, "");
    const u = new URL(base);
    const basePath = u.pathname.replace(/\/+$/, "");
    const canonicalUri = `${basePath}/${encodeRfc3986(this.cfg.bucket)}/${encodeRfc3986(objectKey)}`;
    const url = `${u.origin}${canonicalUri}`;

    const now = new Date();
    const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, ""); // YYYYMMDDTHHMMSSZ
    const dateStamp = amzDate.slice(0, 8);
    const payloadHash = sha256HexBuf(body ?? "");

    const headers: Record<string, string> = {
      host: u.host,
      "x-amz-content-sha256": payloadHash,
      "x-amz-date": amzDate,
    };
    if (body) {
      headers["content-type"] = "application/octet-stream";
      headers["content-length"] = String(body.length);
    }

    const signedHeaderNames = Object.keys(headers).sort();
    const canonicalHeaders = signedHeaderNames.map((k) => `${k}:${headers[k]}\n`).join("");
    const signedHeaders = signedHeaderNames.join(";");

    const canonicalRequest = [method, canonicalUri, "", canonicalHeaders, signedHeaders, payloadHash].join("\n");
    const scope = `${dateStamp}/${this.cfg.region}/s3/aws4_request`;
    const stringToSign = ["AWS4-HMAC-SHA256", amzDate, scope, sha256HexBuf(canonicalRequest)].join("\n");

    const kDate = hmacSha256(`AWS4${this.cfg.secretAccessKey}`, dateStamp);
    const kRegion = hmacSha256(kDate, this.cfg.region);
    const kService = hmacSha256(kRegion, "s3");
    const kSigning = hmacSha256(kService, "aws4_request");
    const signature = createHmac("sha256", kSigning).update(stringToSign).digest("hex");

    const reqHeaders: Record<string, string> = {
      ...headers,
      authorization: `AWS4-HMAC-SHA256 Credential=${this.cfg.accessKeyId}/${scope}, SignedHeaders=${signedHeaders}, Signature=${signature}`,
    };
    delete reqHeaders.host;
    return { url, headers: reqHeaders };
  }

  private objectKey(fileUuid: string): string {
    assertUuid(fileUuid);
    return `${fileUuid}.pdf.enc`;
  }

  async save(fileUuid: string, data: Buffer): Promise<void> {
    const encrypted = packEncryptedEnvelope(data, this.getKey());
    const { url, headers } = this.signedRequest("PUT", this.objectKey(fileUuid), encrypted);
    const res = await this.fetchImpl(url, { method: "PUT", headers, body: new Uint8Array(encrypted) });
    if (!res.ok) throw new Error(`S3 PUT failed with status ${res.status}`);
  }

  async read(fileUuid: string): Promise<Buffer> {
    const { url, headers } = this.signedRequest("GET", this.objectKey(fileUuid));
    const res = await this.fetchImpl(url, { method: "GET", headers, cache: "no-store" });
    if (!res.ok) throw new Error(`S3 GET failed with status ${res.status}`);
    const envelope = Buffer.from(await res.arrayBuffer());
    return unpackEncryptedEnvelope(envelope, this.getKey());
  }

  async delete(fileUuid: string): Promise<void> {
    const { url, headers } = this.signedRequest("DELETE", this.objectKey(fileUuid));
    const res = await this.fetchImpl(url, { method: "DELETE", headers });
    if (!res.ok && res.status !== 404) throw new Error(`S3 DELETE failed with status ${res.status}`);
  }
}

function readS3ConfigFromEnv(): S3Config | null {
  const bucket = process.env.S3_BUCKET?.trim();
  const endpoint = process.env.S3_ENDPOINT?.trim();
  const accessKeyId = process.env.S3_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.S3_SECRET_ACCESS_KEY?.trim();
  if (!bucket || !endpoint || !accessKeyId || !secretAccessKey) return null;
  return {
    bucket,
    endpoint,
    region: process.env.S3_REGION?.trim() || "auto",
    accessKeyId,
    secretAccessKey,
  };
}

let instance: StorageAdapter | null = null;

export function getStorage(): StorageAdapter {
  if (instance) return instance;
  const backend = getStorageBackend();
  const keyFn = () => deriveStorageKey(getStorageEncryptionKey() ?? getSessionSecret());

  if (backend === "s3") {
    const cfg = readS3ConfigFromEnv();
    if (!cfg) throw new Error("STORAGE_BACKEND=s3 requires S3_ENDPOINT, S3_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY.");
    instance = new S3FileStorage(cfg, keyFn);
    return instance;
  }
  if (backend === "db") {
    instance = new DatabaseFileStorage(keyFn);
    return instance;
  }
  if (backend === "local") {
    instance = new LocalFileStorage(getStorageDir());
    return instance;
  }

  // "auto": prefer S3/R2 when configured -> DatabaseStorage on Vercel/Postgres -> LocalFileStorage otherwise.
  const s3 = readS3ConfigFromEnv();
  if (s3) {
    instance = new S3FileStorage(s3, keyFn);
  } else if (process.env.VERCEL === "1" || /^postgres(ql)?:\/\//i.test(process.env.DATABASE_URL ?? "")) {
    instance = new DatabaseFileStorage(keyFn);
  } else {
    instance = new LocalFileStorage(getStorageDir());
  }
  return instance;
}
