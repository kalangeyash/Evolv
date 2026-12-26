import type { Metadata } from "next";
import { SimulatorView } from "@/components/views/simulator-view";

export const metadata: Metadata = { title: "What if" };

export default function Page() {
  return <SimulatorView />;
}
