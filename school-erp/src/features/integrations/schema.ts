import { z } from 'zod';

import type { Option } from '@/components/shared/form-fields';
import { RESEND_PROVIDER } from '@/lib/messaging/resend-provider';
import { SES_API_PROVIDER } from '@/lib/messaging/ses-provider';

/**
 * Integration credentials.
 *
 * Every schema splits into `config` (safe to display: host, sender id, key id)
 * and `secrets` (never sent back to the browser). A blank secret field means
 * "leave the stored value alone", which is what lets the UI render a
 * configured integration without ever having held its password.
 */

const KEEP_EXISTING = z.string().trim().max(500).optional().nullable();

export const SMTP_PROVIDERS: Option[] = [
  { value: 'resend', label: 'Resend (API)' },
  { value: 'ses_api', label: 'Amazon SES (API)' },
  { value: 'kaleyra', label: 'Kaleyra (API)' },
  { value: 'zeptomail', label: 'Zoho ZeptoMail' },
  { value: 'brevo', label: 'Brevo' },
  { value: 'smtp2go', label: 'SMTP2GO' },
  { value: 'custom', label: 'Custom SMTP server' },
  { value: 'sendgrid', label: 'SendGrid' },
  { value: 'mailgun', label: 'Mailgun' },
  { value: 'ses', label: 'Amazon SES (SMTP)' },
  { value: 'postmark', label: 'Postmark' },
];

export { RESEND_PROVIDER };

/**
 * Why Amazon SES appears twice, and which one to choose.
 *
 * `ses` is the SMTP endpoint, reached through the same nodemailer transport as
 * SendGrid and a school's own mail server. `ses_api` is the HTTPS API, reached
 * through `lib/messaging/ses.ts`. They send the same bytes to the same service.
 *
 * The API is the right answer for the shared platform account, because every
 * send here happens in a Vercel function that is destroyed after one request:
 * a connection pool that never sees a second message is not a pool, so SMTP
 * pays four round trips per email where the API pays one. At the volumes this
 * deployment is being built for that is the difference between a campaign that
 * finishes and one that times out.
 *
 * The SMTP option stays because a school that brought its OWN SES account may
 * only have been given SMTP credentials by whoever set it up, and refusing to
 * accept them would be this software deciding something that is not its call.
 *
 * The constant lives in the adapter rather than here. `lib/messaging/send.ts`
 * has to compare against it on every email and this file imports a component
 * type, which would drag a client module into the server-only send path.
 */
export { SES_API_PROVIDER };

/**
 * What each provider's SMTP endpoint actually is.
 *
 * ── Why this is worth hard-coding ─────────────────────────────────────────
 * The five providers differ in hostname and in what they call the username, and
 * in nothing else — that is the whole reason one adapter serves them all. But
 * "what is SendGrid's SMTP host, and what do I put in the username box?" is a
 * documentation search every single time, and the answer is a constant. Getting
 * it wrong produces `535 authentication failed`, which reads like a bad key and
 * sends somebody to regenerate one that was fine.
 *
 * The `username` field below is the fixed literal a provider requires, where it
 * requires one — SendGrid genuinely wants the six letters `apikey` as the
 * username for every account. Null means the provider expects a real one.
 *
 * ── Why the sender still is not here ──────────────────────────────────────
 * Every one of these authenticates a DOMAIN and will then send as any address
 * on it, which is precisely why the sender belongs to the school and not to
 * this table. See `senderIdentity` in `lib/messaging/send.ts`.
 */
export const SMTP_PROVIDER_DEFAULTS: Record<
  string,
  { host: string; port: number; secure: boolean; username: string | null; hint: string }
> = {
  sendgrid: {
    host: 'smtp.sendgrid.net',
    port: 587,
    secure: false,
    username: 'apikey',
    hint: 'The username is the literal word "apikey". The password is the API key itself. Verify your sending domain first, or SendGrid rewrites the sender exactly as Gmail does.',
  },
  mailgun: {
    host: 'smtp.mailgun.org',
    port: 587,
    secure: false,
    username: null,
    hint: 'Username and password come from Mailgun → Sending → Domain settings → SMTP credentials. They are NOT your account login.',
  },
  ses: {
    host: 'email-smtp.us-east-1.amazonaws.com',
    port: 587,
    secure: false,
    username: null,
    hint: 'Change the region in the host if yours is not us-east-1. SMTP credentials are generated in SES and are not your AWS access key. A new account is sandboxed until you request production access.',
  },
  postmark: {
    host: 'smtp.postmarkapp.com',
    port: 587,
    secure: false,
    username: null,
    hint: 'Username and password are both the Server API token from the server you are sending through.',
  },
  zeptomail: {
    host: 'smtp.zeptomail.in',
    port: 587,
    secure: false,
    username: 'emailapikey',
    hint: 'The username is the literal word "emailapikey". The password is the Send Mail token. The host shown is the INDIA data centre. An account created in another region wants smtp.zeptomail.com, and the wrong one fails as if the password were bad.',
  },
  brevo: {
    host: 'smtp-relay.brevo.com',
    port: 587,
    secure: false,
    username: null,
    hint: 'The username and password come from Brevo, under SMTP and API, then SMTP. They are NOT your Brevo login, and the password is an SMTP key.',
  },
  smtp2go: {
    host: 'mail.smtp2go.com',
    port: 587,
    secure: false,
    username: null,
    hint: 'Create an SMTP user under Sending, then SMTP Users. Its username and password are what go here, not your account login.',
  },
};

/**
 * Outgoing email.
 *
 * Two shapes behind one form. A classic SMTP server needs a host, a port and a
 * password; Kaleyra needs an account SID and an API key and no host at all. The
 * fields are all optional in the object and required by `superRefine` per
 * provider, because making `host` unconditionally required would leave a school
 * on Kaleyra unable to save, and making it optional without the refinement
 * would let a school on SMTP save a configuration that cannot send.
 *
 * ── Why there is no sender address here any more ──────────────────────────
 * There used to be, and it was required. It moved to Settings → School profile,
 * which is the one place the SCHOOL can reach — one mail server is shared by
 * every tenant, so the only per-school part of sending is who it comes from,
 * and that is not an operator's decision to make. `from_name`/`from_email`
 * remain in the shape, unrequired, so a tenant configured before the move keeps
 * sending until its profile is filled in; see `senderIdentity` in
 * `lib/messaging/send.ts` for which one wins.
 */
export const smtpSchema = z
  .object({
    provider: z.string().trim().min(1, 'Choose a provider'),
    is_enabled: z.boolean(),
    host: z.string().trim().max(200).optional().nullable(),
    port: z.coerce.number<number>().int().min(1).max(65535).optional().nullable(),
    secure: z.boolean(),
    /** Legacy fallbacks only. The school profile is the sender — see above. */
    from_name: z.string().trim().max(120).optional().nullable(),
    from_email: z
      .union([z.email('Enter a valid sender address'), z.literal('')])
      .optional()
      .nullable(),
    username: z.string().trim().max(200).optional().nullable(),
    /** Kaleyra's account SID. Ignored by the SMTP providers. */
    sid: z.string().trim().max(120).optional().nullable(),
    /* ---- Amazon SES over the API ---------------------------------------- */
    /** The SES region. Mail is sent from here, and an identity verified in one
     *  region is unknown in every other — the commonest SES surprise. */
    region: z.string().trim().max(40).optional().nullable(),
    /**
     * The domain this platform has verified with SES, which is what lets a
     * school send on day one without touching its own DNS. Schools go out as
     * `<school code>@<this domain>` with Reply-To their own office address.
     * See `resolveMailSender` in `lib/messaging/send.ts`.
     */
    mail_domain: z.string().trim().max(200).optional().nullable(),
    /** Not a secret — an identifier, like Kaleyra's SID, and shown as one. */
    access_key_id: z.string().trim().max(128).optional().nullable(),
    /**
     * SES stamps this on every message and reports bounces against it. Setting
     * it before an event destination exists is harmless and means the day
     * bounce handling is built, the history is already tagged.
     */
    configuration_set: z.string().trim().max(64).optional().nullable(),
    password: KEEP_EXISTING,
    api_key: KEEP_EXISTING,
    secret_access_key: KEEP_EXISTING,
  })
  .superRefine((values, ctx) => {
    if (values.provider === RESEND_PROVIDER) {
      /*
        No host and no port — this provider does not speak SMTP here, for the
        reason written at the top of `lib/messaging/resend.ts`.

        `api_key` is deliberately NOT required: blank means "keep the stored
        one", which is what lets this form render and re-save a configured
        account without the browser ever having held the key.
      */
      if (!values.mail_domain?.trim()) {
        ctx.addIssue({
          code: 'custom',
          path: ['mail_domain'],
          message:
            'Name the verified domain schools send from, or no school without its own DNS can send at all.',
        });
      } else if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(values.mail_domain.trim())) {
        ctx.addIssue({
          code: 'custom',
          path: ['mail_domain'],
          message: 'That is not a domain. Enter it on its own, such as mail.example.com, with no @ and no https.',
        });
      } else if (/^(gmail|yahoo|outlook|hotmail|rediffmail)\./i.test(values.mail_domain.trim())) {
        /*
          The one mistake this form exists to catch.

          A free-mail domain here looks like it should work — the school states
          a gmail.com address, so why not send from gmail.com? Because nobody
          but Google may authenticate as gmail.com: SPF cannot list Resend and
          DKIM signs as the wrong domain, so DMARC fails twice and the mail is
          spam-foldered or refused outright. Resend rejects the domain anyway,
          but it does so at SEND time, which means the mistake is found by a
          parent not receiving a fee reminder rather than by the person making
          it. See `resolveMailSender` for what to do instead.
        */
        ctx.addIssue({
          code: 'custom',
          path: ['mail_domain'],
          message:
            'This must be a domain you own and can add DNS records to. A gmail.com or yahoo.com address cannot be a sending domain, because no provider is allowed to authenticate as one.',
        });
      }
      return;
    }
    if (values.provider === SES_API_PROVIDER) {
      // No host and no port: this provider does not speak SMTP at all, and
      // requiring them would make the form unsavable for the one configuration
      // the platform actually runs on.
      if (!values.region?.trim()) {
        ctx.addIssue({ code: 'custom', path: ['region'], message: 'SES needs a region.' });
      }
      if (!values.access_key_id?.trim()) {
        ctx.addIssue({
          code: 'custom',
          path: ['access_key_id'],
          message: 'SES needs the access key ID.',
        });
      }
      if (!values.mail_domain?.trim()) {
        ctx.addIssue({
          code: 'custom',
          path: ['mail_domain'],
          message: 'Name the verified domain schools send from, or no school without its own DNS can send at all.',
        });
      } else if (!/^[a-z0-9.-]+\.[a-z]{2,}$/i.test(values.mail_domain.trim())) {
        ctx.addIssue({
          code: 'custom',
          path: ['mail_domain'],
          message: 'That is not a domain. Enter it on its own, such as mail.example.com, with no @ and no https.',
        });
      }
      return;
    }
    if (values.provider === 'kaleyra') {
      if (!values.sid?.trim()) {
        ctx.addIssue({ code: 'custom', path: ['sid'], message: 'Kaleyra needs the account SID.' });
      }
      return;
    }
    if (!values.host?.trim()) {
      ctx.addIssue({ code: 'custom', path: ['host'], message: 'SMTP host is required.' });
    }
    if (!values.port) {
      ctx.addIssue({ code: 'custom', path: ['port'], message: 'SMTP port is required.' });
    }
  });

export type SmtpInput = z.infer<typeof smtpSchema>;

export const PAYMENT_PROVIDERS: Option[] = [
  { value: 'razorpay', label: 'Razorpay' },
  { value: 'cashfree', label: 'Cashfree' },
  { value: 'payu', label: 'PayU' },
  { value: 'atom', label: 'Atom (NTT DATA)' },
  { value: 'stripe', label: 'Stripe' },
  { value: 'ccavenue', label: 'CCAvenue' },
];

export const paymentSchema = z.object({
  provider: z.string().trim().min(1, 'Choose a provider'),
  is_enabled: z.boolean(),
  mode: z.enum(['test', 'live']),
  key_id: z.string().trim().min(1, 'Key ID is required').max(200),
  // Shown on the receipt and the gateway's hosted checkout page.
  display_name: z.string().trim().max(120).optional().nullable(),
  key_secret: KEEP_EXISTING,
  webhook_secret: KEEP_EXISTING,
});

export type PaymentInput = z.infer<typeof paymentSchema>;

/** Which keys of each schema are credentials rather than displayable config. */
export const SECRET_KEYS = {
  // `secret_access_key` joins the other two rather than replacing them: one
  // `smtp` row is a mail server, a Kaleyra account, an SES account or a Resend
  // account, and the writer strips whichever of them the chosen provider does
  // not use. A key list per provider would have to be threaded through
  // `saveIntegration`, which takes a KIND and has no business knowing about
  // providers at all. Resend needed no entry here — it signs with `api_key`,
  // which Kaleyra already put on the list.
  smtp: ['password', 'api_key', 'secret_access_key'],
  sms: ['api_key', 'auth_token'],
  payment: ['key_secret', 'webhook_secret'],
  whatsapp: ['access_token', 'webhook_secret', 'meta_media_token'],
  storage: [],
} as const;

/**
 * A dry run of a school's mail account.
 *
 * `to` is optional and the distinction is the point. Blank means "open the
 * connection and authenticate, then hang up" — nodemailer's `verify()`, which
 * proves the host, the port and the password without putting anything in
 * anybody's inbox. An address means "and then actually send one", which is the
 * only way to prove the last mile: that the provider will RELAY as this
 * school's sender address rather than refusing it as an unverified domain.
 *
 * A provider that authenticates happily and then rejects the envelope sender is
 * the common failure here, and `verify()` alone would call that configuration
 * good.
 */
export const smtpTestSchema = z.object({
  to: z.union([z.email('Enter a valid address'), z.literal('')]).optional(),
});

export type SmtpTestInput = z.infer<typeof smtpTestSchema>;
