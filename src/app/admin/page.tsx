import { redirect } from "next/navigation";
import { getAdmin } from "@/lib/adminAuth";
import { listAdminDocuments } from "@/lib/documents";
import { getMaxUploadBytes } from "@/lib/env";
import AdminDashboard from "./AdminDashboard";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const admin = await getAdmin();
  if (!admin) redirect("/admin/login");
  const documents = await listAdminDocuments();
  return (
    <AdminDashboard
      adminEmail={admin.email}
      initialDocuments={documents}
      maxUploadMb={Math.round(getMaxUploadBytes() / 1024 / 1024)}
    />
  );
}
