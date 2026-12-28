import { cn } from "@/lib/utils/cn";

/** Toggle in the shape of a pill. Its own file so lists can use it without loading the 3D view. */
export function Chip({ on, onClick, children, className }: { on: boolean; onClick: () => void; children: React.ReactNode; className?: string }) {
  return <button type="button" aria-pressed={on} onClick={onClick} className={cn("min-h-9 rounded-full border px-3 text-[12.5px] font-medium transition-colors", on ? "border-line-strong bg-surface-3 text-text" : "border-line text-muted hover:text-text", className)}>{children}</button>;
}
