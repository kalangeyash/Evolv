"use client";
import { useCallback, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ConflictError, NotFoundError, describeCloudError } from "@/lib/cloud/errors";
import { invalidateTables } from "@/lib/sync/query-client";

export type ActionResult<T> = { ok: true; value: T } | { ok: false; error: unknown };

/**
 * Run a mutation with consistent feedback: a success toast, or an error
 * toast that says what happened and that nothing was saved. Never fails
 * silently, and never claims success for a write the server did not confirm.
 *
 * When another device changed the record first, the latest data is reloaded
 * so the user can review it and save again.
 */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const run = useCallback(
    async <T,>(fn: () => Promise<T>, success?: string): Promise<ActionResult<T>> => {
      setBusy(true);
      try {
        const value = await fn();
        if (success) toast.success(success);
        return { ok: true, value };
      } catch (err) {
        toast.error(describeCloudError(err), { duration: 8000 });
        if (err instanceof ConflictError || err instanceof NotFoundError) void invalidateTables(qc, "all");
        if (process.env.NODE_ENV !== "production") console.error(err);
        return { ok: false, error: err };
      } finally {
        setBusy(false);
      }
    },
    [qc],
  );
  return { run, busy };
}
