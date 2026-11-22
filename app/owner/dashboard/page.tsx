import { redirect } from "next/navigation";

// The owner card hub was merged into /dashboard (same menu, one click less after sign-in).
// Kept so old bookmarks and links still land in the right place; /dashboard checks access.
export default function OwnerDashboardPage() {
  redirect("/dashboard");
}
