/**
 * Content-Security-Policy for the static site, delivered as a <meta> tag
 * because GitHub Pages cannot send response headers.
 *
 * The important line is connect-src: the page may only send data to itself
 * and to this build's Supabase project, so even injected script could not
 * post health records elsewhere. 'unsafe-inline' is required by Next.js's
 * inline bootstrap scripts in a static export and by the theme pre-paint script.
 * (frame-ancestors cannot be set from a meta tag.)
 */
export function contentSecurityPolicy(supabaseUrl: string | undefined): string {
  let api = "";
  try {
    if (supabaseUrl) {
      const u = new URL(supabaseUrl);
      const ws = u.protocol === "https:" ? "wss:" : "ws:";
      api = ` ${u.origin} ${ws}//${u.host}`;
    }
  } catch {
    api = "";
  }
  return [
    "default-src 'self'",
    "script-src 'self' 'unsafe-inline'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    `connect-src 'self'${api}`,
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
  ].join("; ");
}
