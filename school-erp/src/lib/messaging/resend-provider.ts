/**
 * The one string that says "this account speaks Resend over HTTPS".
 *
 * Alone in its own module for the same reason `SES_API_PROVIDER` is: both ends
 * need it and neither may import the other. `features/integrations/schema.ts`
 * names it in a dropdown and pulls in a React component type to do so;
 * `lib/messaging/send.ts` is `server-only` and compares against it on every
 * email. Either import across that line drags the wrong half of the app into
 * the other.
 *
 * No `server-only` here on purpose: this is a literal, and the browser is
 * allowed to know which provider it has selected.
 */
export const RESEND_PROVIDER = 'resend';
