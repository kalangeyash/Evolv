import type { Metadata } from "next";
import { SignupView } from "@/components/auth/auth-views";

export const metadata: Metadata = { title: "Create account" };

export default function Page() {
  return <SignupView />;
}
