import type { Document, ViewerSession } from "@prisma/client";
import { prisma } from "./db";
import { publicSessionId } from "./viewerSession";

export interface ActiveViewerSessionDTO {
  id: string;
  sid: string;
  ipAddress: string;
  userAgent: string;
  clientType: string;
  createdAt: string;
  expiresAt: string;
}

export interface AdminDocumentDTO {
  id: string;
  slug: string;
  title: string;
  description: string | null;
  originalName: string;
  fileSize: number;
  pageCount: number;
  passwordDurationSec: number;
  sessionDurationSec: number;
  gracePeriodSec: number;
  isActive: boolean;
  allowWebViewer: boolean;
  allowMobileWeb: boolean;
  createdAt: string;
  activeSessions: number;
  sessions: ActiveViewerSessionDTO[];
}

function toSessionDTO(s: ViewerSession): ActiveViewerSessionDTO {
  return {
    id: s.id,
    sid: publicSessionId(s),
    ipAddress: s.ipAddress,
    userAgent: s.userAgent,
    clientType: s.clientType,
    createdAt: s.createdAt.toISOString(),
    expiresAt: s.expiresAt.toISOString(),
  };
}

/** Never expose `secret` or `fileUuid` outside the server. */
export function toAdminDTO(doc: Document, activeSessionsList: ViewerSession[] = []): AdminDocumentDTO {
  return {
    id: doc.id,
    slug: doc.slug,
    title: doc.title,
    description: doc.description,
    originalName: doc.originalName,
    fileSize: doc.fileSize,
    pageCount: doc.pageCount,
    passwordDurationSec: doc.passwordDurationSec,
    sessionDurationSec: doc.sessionDurationSec,
    gracePeriodSec: doc.gracePeriodSec,
    isActive: doc.isActive,
    allowWebViewer: doc.allowWebViewer,
    allowMobileWeb: doc.allowMobileWeb,
    createdAt: doc.createdAt.toISOString(),
    activeSessions: activeSessionsList.length,
    sessions: activeSessionsList.map(toSessionDTO),
  };
}

export async function listAdminDocuments(): Promise<AdminDocumentDTO[]> {
  const now = new Date();
  const docs = await prisma.document.findMany({
    orderBy: { createdAt: "desc" },
    include: {
      sessions: {
        where: { revokedAt: null, expiresAt: { gt: now } },
        orderBy: { createdAt: "desc" },
      },
    },
  });
  return docs.map((d) => toAdminDTO(d, d.sessions));
}

export async function getAdminDocumentDTO(id: string): Promise<AdminDocumentDTO | null> {
  const now = new Date();
  const doc = await prisma.document.findUnique({
    where: { id },
    include: {
      sessions: {
        where: { revokedAt: null, expiresAt: { gt: now } },
        orderBy: { createdAt: "desc" },
      },
    },
  });
  return doc ? toAdminDTO(doc, doc.sessions) : null;
}
