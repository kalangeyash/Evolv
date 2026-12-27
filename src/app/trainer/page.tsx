import type { Metadata } from "next";
import { TrainingView } from "@/components/views/training-view";

export const metadata: Metadata = { title: "Trainer" };

export default function Page() {
  return <TrainingView />;
}
