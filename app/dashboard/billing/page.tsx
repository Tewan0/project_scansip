import type { Metadata } from "next";
import { BillingPortal } from "@/components/billing-portal";

export const metadata: Metadata = {
  title: "แพ็กเกจและบิล",
  robots: { index: false, follow: false },
};

export default function BillingPage() {
  return <BillingPortal />;
}
