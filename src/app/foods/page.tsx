import type { Metadata } from "next";
import { FoodsView } from "@/components/views/foods-view";

export const metadata: Metadata = { title: "Foods" };

export default function Page() {
  return <FoodsView />;
}
