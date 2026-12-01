import { redirect } from "next/navigation";
import { validateAdminSession } from "@home-digital/core";
import { getSessionCookieValue } from "@/lib/http";
import AdminDashboardApp from "@/components/admin/AdminDashboardApp";

export const dynamic = "force-dynamic";

export default async function AdminPage() {
  const token = await getSessionCookieValue();
  const admin = await validateAdminSession(token);
  if (!admin) {
    redirect("/admin/login");
  }
  return <AdminDashboardApp initialAdmin={admin} />;
}
