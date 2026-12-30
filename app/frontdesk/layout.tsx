import type { Metadata } from "next";
import { requirePageAccess } from "@/lib/auth";
import { OperationsShell } from "@/components/operations-shell";

export const metadata: Metadata = {
  title: "หน้าร้านและผังโต๊ะ",
  robots: { index: false, follow: false },
};
export default async function FrontdeskLayout({ children }: { children: React.ReactNode }) {
  const { role, store } = await requirePageAccess(["owner", "cashier"]);
  return <OperationsShell role={role} storeName={store.name}>{children}</OperationsShell>;
}

