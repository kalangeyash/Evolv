/**
 * Error types for cloud persistence, and the plain-language messages shown to
 * the user. Every message states whether anything was saved.
 */

export class ValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ValidationError";
  }
}

export class OfflineError extends Error {
  constructor(message = "You are offline. Nothing was saved — your changes are still in the form. Reconnect and try again.") {
    super(message);
    this.name = "OfflineError";
  }
}

export class ConflictError extends Error {
  constructor(message = "This record was changed on another device. EVOLV has loaded the latest version; review it and save again.") {
    super(message);
    this.name = "ConflictError";
  }
}

export class NotFoundError extends Error {
  constructor(message = "That record no longer exists — it may have been deleted on another device.") {
    super(message);
    this.name = "NotFoundError";
  }
}

export class AuthRequiredError extends Error {
  constructor(message = "Your session has ended. Sign in again; nothing was saved.") {
    super(message);
    this.name = "AuthRequiredError";
  }
}

/** A failed database request, carrying the PostgREST/Postgres error code. */
export class CloudError extends Error {
  code: string;
  status: number;
  network: boolean;
  constructor(message: string, code = "", status = 0, network = false) {
    super(message);
    this.name = "CloudError";
    this.code = code;
    this.status = status;
    this.network = network;
  }
}

interface RawError {
  message?: string;
  code?: string;
  details?: string | null;
  hint?: string | null;
}

const NETWORK_RE = /failed to fetch|fetch failed|network|load failed|networkerror|timed out|ECONNREFUSED|ENOTFOUND|aborted/i;

/** Convert a supabase-js error object into a typed error. */
export function toCloudError(err: RawError | null | undefined, status = 0): Error {
  const message = err?.message ?? "Unknown database error";
  const code = err?.code ?? "";
  if (code === "EV409") return new ConflictError();
  if (code === "EV404") return new NotFoundError();
  if (code === "28000" || code === "PGRST301" || code === "PGRST303" || status === 401) return new AuthRequiredError();
  const network = (status === 0 && !code) || NETWORK_RE.test(message) || status === 502 || status === 503 || status === 504;
  return new CloudError(message, code, status, network);
}

export function isNetworkError(err: unknown): boolean {
  if (err instanceof OfflineError) return true;
  if (err instanceof CloudError) return err.network;
  if (err instanceof TypeError) return NETWORK_RE.test(err.message);
  return false;
}

/** Message for the user. Never includes record contents. */
export function describeCloudError(err: unknown): string {
  if (
    err instanceof ValidationError ||
    err instanceof OfflineError ||
    err instanceof ConflictError ||
    err instanceof NotFoundError ||
    err instanceof AuthRequiredError ||
    (err as Error)?.name === "ImportBlockedError" ||
    (err as Error)?.name === "ConfigError"
  ) {
    return (err as Error).message;
  }
  if (err instanceof CloudError) {
    if (err.network) return "EVOLV could not reach the cloud database. Nothing was saved. Check your connection and try again.";
    switch (err.code) {
      case "23505":
        return "This would create a duplicate record, so nothing was saved.";
      case "23514":
      case "22P02":
      case "22003":
      case "22007":
      case "22008":
        return "A value is outside the range EVOLV accepts, so nothing was saved.";
      case "23503":
        return "A related record is missing (it may have been deleted on another device). Nothing was saved.";
      case "42501":
        return "You do not have permission to change that record. Nothing was saved.";
      case "54000":
        return "That change is too large to save in one step. Nothing was saved.";
      case "57014":
        return "The database took too long to respond. Nothing was saved; try again.";
      case "PGRST205":
      case "PGRST202":
      case "42P01":
      case "42883":
        return "The EVOLV database is not set up yet (its tables or functions are missing). Apply the migrations in supabase/migrations — see DEPLOYMENT.md. Nothing was saved.";
    }
    return `The database request failed (${err.code || err.status || "unknown"}). Nothing was saved.`;
  }
  const msg = (err as Error)?.message;
  return msg ? `Something went wrong: ${msg}` : "Something went wrong. Nothing was saved.";
}
