import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { prisma } from "@/lib/db";
import { isMobileBrowserUserAgent } from "@/lib/viewerSessionPolicy";
import ViewerClient from "./ViewerClient";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ slug: string }> };

async function getDoc(slug: string) {
  return prisma.document.findUnique({
    where: { slug },
    select: { title: true, description: true, isActive: true, allowWebViewer: true, allowMobileWeb: true },
  });
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const doc = await getDoc((await params).slug);
  return { title: doc ? `${doc.title} · Protected document` : "Document not found", robots: { index: false } };
}

// Route-scoped print block (in addition to the global rule in globals.css).
const PRINT_BLOCK_CSS = "@media print { html, body { display: none !important; visibility: hidden !important; } }";

export default async function ViewPage({ params }: Props) {
  const { slug } = await params;
  const doc = await getDoc(slug);
  if (!doc) notFound();
  const ua = (await headers()).get("user-agent") ?? "";
  return (
    <>
      <style data-testid="viewer-print-block" dangerouslySetInnerHTML={{ __html: PRINT_BLOCK_CSS }} />
      <ViewerClient
        slug={slug}
        title={doc.title}
        description={doc.description}
        isActive={doc.isActive}
        allowWebViewer={doc.allowWebViewer}
        allowMobileWeb={doc.allowMobileWeb}
        initialIsMobileBrowser={isMobileBrowserUserAgent(ua)}
      />
    </>
  );
}
