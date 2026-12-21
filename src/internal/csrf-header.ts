/**
 * The CSRF header name, shared by the server check and the browser client (kept apart so the UI
 * bundle does not import server code).
 *
 * @module
 */

/**
 * The header a client adds to a `POST` that has no JSON body (a bodyless action, a form upload), so
 * it is preflighted cross-origin and passes the panel's CSRF check. The kit's UI client sends it.
 */
export const CSRF_HEADER = "x-xtandard-csrf";

/** The `Content-Type`s a cross-site form can send (CORS-safelisted). */
export const FORM_CONTENT_TYPES: ReadonlySet<string> = new Set([
  "application/x-www-form-urlencoded",
  "multipart/form-data",
  "text/plain",
]);

/** Whether a `Content-Type` (or its absence) is one a cross-site form can send. */
export function formLike(contentType: string | null): boolean {
  if (contentType === null) return true;
  return FORM_CONTENT_TYPES.has(contentType.split(";")[0]!.trim().toLowerCase());
}
