import { redirect } from "next/navigation";

import { requireAuth, resolveActiveOrg } from "@/lib/auth/server";

import { CplClient } from "./_client";

export const dynamic = "force-dynamic";
export const metadata = { title: "Custo por lead" };

export default async function CplPage() {
  const user = await requireAuth();
  const activeOrg = await resolveActiveOrg(user);
  if (!activeOrg) redirect("/app");
  return <CplClient />;
}
