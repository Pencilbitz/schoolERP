/**
 * The one string that says "this account speaks SES over HTTPS".
 *
 * It sits alone in its own module because both ends need it and neither may
 * import the other. `features/integrations/schema.ts` names it in a dropdown
 * and pulls in a React component type to do so; `lib/messaging/send.ts` is
 * `server-only` and compares against it on every email. Importing the schema
 * from the sender would drag a client module into the send path, and importing
 * the sender from the schema would drag `server-only` into a form.
 *
 * No `server-only` here on purpose: this is a literal, and the browser is
 * allowed to know which provider it has selected.
 */
export const SES_API_PROVIDER = 'ses_api';
