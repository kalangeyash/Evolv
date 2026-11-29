import type { Metadata } from "next";
import { AccountView } from "@/components/views/account-view";

export const metadata: Metadata = { title: "Account" };

export default function Page() {
  return <AccountView />;
}
