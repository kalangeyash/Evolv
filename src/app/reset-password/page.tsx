import type { Metadata } from "next";
import { ResetPasswordView } from "@/components/auth/auth-views";

export const metadata: Metadata = { title: "Choose a new password" };

export default function Page() {
  return <ResetPasswordView />;
}
