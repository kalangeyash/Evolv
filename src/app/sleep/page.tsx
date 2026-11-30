import type { Metadata } from "next";
import { SleepView } from "@/components/views/sleep-view";

export const metadata: Metadata = { title: "Sleep & Recovery" };

export default function Page() {
  return <SleepView />;
}
