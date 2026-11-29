import * as React from "react";
import { cn } from "@/lib/utils/cn";

export function Card({ className, interactive, ...props }: React.HTMLAttributes<HTMLDivElement> & { interactive?: boolean }) {
  return (
    <div
      className={cn(
        "min-w-0 rounded-[var(--radius-lg)] border border-line bg-surface shadow-[var(--shadow-card)]",
        interactive && "hover-lift",
        className,
      )}
      {...props}
    />
  );
}

export function CardHeader({
  title,
  description,
  action,
  className,
  info,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
  /** Inline explanation control, typically an <InfoTip>. */
  info?: React.ReactNode;
}) {
  return (
    <div className={cn("flex flex-wrap items-start justify-between gap-x-3 gap-y-2 px-5 pt-4", className)}>
      <div className="min-w-0">
        <h2 className="flex items-center gap-1 text-[15px] font-semibold text-text">
          {title}
          {info}
        </h2>
        {description ? <p className="mt-0.5 text-[13px] text-muted">{description}</p> : null}
      </div>
      {action ? <div className="flex min-w-0 max-w-full items-center gap-2">{action}</div> : null}
    </div>
  );
}

export function CardBody({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-5 pb-5 pt-3", className)} {...props} />;
}

/** Footer row for a card: sample size, date range, drill-down link. */
export function CardFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-2.5 text-small text-muted", className)} {...props} />;
}

/**
 * Heading for a group of cards on a page ("Today", "Trends", "History").
 * Gives long pages a scannable rhythm without wrapping everything in a card.
 */
export function SectionHeader({
  title,
  description,
  action,
  id,
  className,
}: {
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  id?: string;
  className?: string;
}) {
  return (
    <div className={cn("mb-3 mt-8 flex flex-wrap items-end justify-between gap-2 first:mt-0", className)}>
      <div className="min-w-0">
        <h2 id={id} className="font-display text-h2 font-semibold text-text">
          {title}
        </h2>
        {description ? <p className="mt-0.5 text-small text-muted">{description}</p> : null}
      </div>
      {action ? <div className="no-print flex items-center gap-2">{action}</div> : null}
    </div>
  );
}
