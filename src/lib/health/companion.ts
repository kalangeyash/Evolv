/**
 * Opening the EVOLV iPhone app from the website.
 *
 * A website cannot read Apple Health: only the native app can. The website's
 * "Open EVOLV on iPhone" button asks iOS to open the app through its URL scheme
 * (evolv://sync), which makes the app run a sync. If the app is not installed,
 * iOS cannot open the link and the page stays visible, so after a short wait
 * the website shows installation instructions instead.
 *
 * Universal Links would need an apple-app-site-association file at the root
 * of a domain EVOLV controls; a GitHub Pages project site (/Evolv/) cannot
 * serve one, so the custom scheme is used.
 */

export const COMPANION_SCHEME_URL = "evolv://sync";

export type OpenResult = "opened" | "not-installed" | "unsupported";

export function canOpenCompanion(): boolean {
  if (typeof navigator === "undefined") return false;
  return /iPhone|iPod/.test(navigator.userAgent) || (/iPad/.test(navigator.userAgent) && "ontouchend" in document);
}

/**
 * Tries to open the EVOLV iPhone app. Resolves "opened" if the page was hidden (iOS
 * switched to the app), otherwise "not-installed" after `waitMs`.
 */
export function openCompanion(waitMs = 1600): Promise<OpenResult> {
  if (!canOpenCompanion()) return Promise.resolve("unsupported");
  return new Promise((resolve) => {
    let done = false;
    const finish = (r: OpenResult) => {
      if (done) return;
      done = true;
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("pagehide", onHide);
      window.clearTimeout(timer);
      resolve(r);
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") finish("opened");
    };
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("pagehide", onHide);
    const timer = window.setTimeout(() => finish(document.visibilityState === "hidden" ? "opened" : "not-installed"), waitMs);
    window.location.href = COMPANION_SCHEME_URL;
  });
}
