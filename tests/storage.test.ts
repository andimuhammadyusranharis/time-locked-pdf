import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DatabaseFileStorage,
  LocalFileStorage,
  S3FileStorage,
  decryptPdfParts,
  deriveStorageKey,
  encryptPdfParts,
  packEncryptedEnvelope,
  unpackEncryptedEnvelope,
  type StoredFileRepo,
} from "@/lib/storage";

const SAMPLE_PDF = Buffer.from("%PDF-1.7\n1 0 obj << /Type /Catalog >> endobj\n%%EOF\n");
const KEY = deriveStorageKey("unit-test-master-secret-at-least-32-chars!!");

describe("AES-256-GCM at-rest PDF encryption", () => {
  it("encrypts and decrypts cleanly while hiding %PDF- plaintext", () => {
    const parts = encryptPdfParts(SAMPLE_PDF, KEY);
    expect(parts.iv).toHaveLength(12);
    expect(parts.authTag).toHaveLength(16);
    expect(parts.ciphertext.includes(Buffer.from("%PDF-"))).toBe(false);
    expect(decryptPdfParts(parts, KEY).equals(SAMPLE_PDF)).toBe(true);
  });

  it("rejects tampered ciphertext, tampered authTag, truncated envelope, or wrong key", () => {
    const env = packEncryptedEnvelope(SAMPLE_PDF, KEY);
    expect(unpackEncryptedEnvelope(env, KEY).equals(SAMPLE_PDF)).toBe(true);

    const flipped = Buffer.from(env);
    flipped[flipped.length - 1] ^= 0xff;
    expect(() => unpackEncryptedEnvelope(flipped, KEY)).toThrow();

    const badTag = Buffer.from(env);
    badTag[14] ^= 0xff;
    expect(() => unpackEncryptedEnvelope(badTag, KEY)).toThrow();

    expect(() => unpackEncryptedEnvelope(Buffer.alloc(10), KEY)).toThrow(/truncated/);
    expect(() => unpackEncryptedEnvelope(env, deriveStorageKey("wrong-secret"))).toThrow();
  });
});

describe("DatabaseFileStorage (Serverless Postgres StoredFile)", () => {
  function makeMemoryRepo(): { repo: StoredFileRepo; rawRows: Map<string, { ciphertext: Uint8Array; iv: Uint8Array; authTag: Uint8Array }> } {
    const rawRows = new Map<string, { ciphertext: Uint8Array; iv: Uint8Array; authTag: Uint8Array }>();
    const repo: StoredFileRepo = {
      async create({ data }) {
        rawRows.set(data.fileUuid, { ciphertext: data.ciphertext, iv: data.iv, authTag: data.authTag });
      },
      async findUnique({ where }) {
        return rawRows.get(where.fileUuid) ?? null;
      },
      async deleteMany({ where }) {
        rawRows.delete(where.fileUuid);
      },
    };
    return { repo, rawRows };
  }

  it("stores encrypted bytes, reads back exact PDF, and deletes cleanly", async () => {
    const { repo, rawRows } = makeMemoryRepo();
    const store = new DatabaseFileStorage(() => KEY, repo);
    const id = randomUUID();

    await store.save(id, SAMPLE_PDF);
    const stored = rawRows.get(id)!;
    expect(Buffer.from(stored.ciphertext).includes(Buffer.from("%PDF-"))).toBe(false);

    const roundTrip = await store.read(id);
    expect(roundTrip.equals(SAMPLE_PDF)).toBe(true);

    await store.delete(id);
    await expect(store.read(id)).rejects.toThrow(/not found/);
    await expect(store.save("../not-a-uuid", SAMPLE_PDF)).rejects.toThrow(/Invalid file id/);
  });
});

describe("S3FileStorage (Cloudflare R2 / S3 SigV4 + AES-256-GCM)", () => {
  it("signs PUT/GET/DELETE with AWS4-HMAC-SHA256 and encrypts objects in transit/at rest", async () => {
    const objects = new Map<string, Buffer>();
    const seenAuthHeaders: string[] = [];

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      seenAuthHeaders.push(headers.authorization ?? "");
      const method = init?.method ?? "GET";
      if (method === "PUT") {
        objects.set(url, Buffer.from(init?.body as Uint8Array));
        return new Response(null, { status: 200 });
      }
      if (method === "GET") {
        const body = objects.get(url);
        if (!body) return new Response(null, { status: 404 });
        return new Response(new Uint8Array(body), { status: 200 });
      }
      if (method === "DELETE") {
        objects.delete(url);
        return new Response(null, { status: 204 });
      }
      return new Response(null, { status: 405 });
    };

    const s3 = new S3FileStorage(
      {
        endpoint: "https://acct.r2.cloudflarestorage.com",
        region: "auto",
        bucket: "private-pdfs",
        accessKeyId: "AKIAIOSFODNN7EXAMPLE",
        secretAccessKey: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY",
      },
      () => KEY,
      mockFetch,
    );

    const id = randomUUID();
    await s3.save(id, SAMPLE_PDF);
    expect(seenAuthHeaders[0]).toMatch(/^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/\d{8}\/auto\/s3\/aws4_request/);

    const [[storedUrl, rawEncrypted]] = [...objects.entries()];
    expect(storedUrl).toBe(`https://acct.r2.cloudflarestorage.com/private-pdfs/${id}.pdf.enc`);
    expect(rawEncrypted.includes(Buffer.from("%PDF-"))).toBe(false);

    expect((await s3.read(id)).equals(SAMPLE_PDF)).toBe(true);
    await s3.delete(id);
    expect(objects.size).toBe(0);
  });
});

describe("LocalFileStorage", () => {
  it("round-trips and deletes files on disk", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tlp-store-"));
    try {
      const local = new LocalFileStorage(dir);
      const id = randomUUID();
      await local.save(id, SAMPLE_PDF);
      expect((await local.read(id)).equals(SAMPLE_PDF)).toBe(true);
      await local.delete(id);
      await local.delete(id); // idempotent
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
});
