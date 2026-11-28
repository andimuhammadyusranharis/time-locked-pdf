import { PrismaClient } from "@prisma/client";

const g = globalThis as unknown as { __tlpPrisma?: PrismaClient };

export const prisma: PrismaClient = g.__tlpPrisma ?? new PrismaClient();

if (process.env.NODE_ENV !== "production") g.__tlpPrisma = prisma;
