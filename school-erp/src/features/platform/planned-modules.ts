import type { ConsoleModule } from '@/features/platform/permissions';

export interface PlannedModuleSpec {
  title: string;
  summary: string;
  capabilities: string[];
  spec: string;
}

/**
 * Content for modules that are specified but not yet built.
 *
 * Kept in one place so a placeholder screen stays truthful as the specs evolve,
 * and so it is obvious at a glance how much of the console remains. Each entry
 * is a précis of its design document, not marketing copy — an operator reading
 * it should be able to tell whether the thing they need is coming.
 */
export const PLANNED_MODULES: Partial<Record<ConsoleModule, PlannedModuleSpec>> = {
  overview: {
    title: 'Platform dashboard',
    summary:
      'The headline figures, revenue and growth charts, what needs attention, and honest system health.',
    capabilities: [
      'School, revenue, people and usage figures, each against the period before',
      'A chart of what pushed monthly revenue up or down, and school growth over time',
      'One list of what needs attention: unpaid invoices, trials running out, late replies, failed jobs',
      'Health figures that each name where they came from and how old they are',
      'Shortcut buttons, and letting each person arrange their own dashboard',
    ],
    spec: 'docs/architecture/super-admin/01-dashboard.md',
  },
  // Plans and subscriptions are built. What remains listed here is only what is
  // still deferred, rendered as a "Not in this build yet" section beneath the
  // working screen — so the page is honest about its own edges rather than
  // implying the module is finished.
  plans: {
    title: 'Plans',
    summary: 'Still to come in the catalogue.',
    capabilities: [
      'Price history, so changing a price leaves schools already signed up on the old one',
      'Prices in other currencies, with exchange rates',
      'Purchasable add-ons priced separately from the base plan',
      'Coupons, promo codes and discount rules',
      'Limits on API and AI use, alongside the five limits we have now',
      'Migrate every subscriber from one plan to another, with a dry run first',
    ],
    spec: 'docs/architecture/super-admin/03-subscriptions.md',
  },
  subscriptions: {
    title: 'Subscriptions',
    summary: 'Still to come in subscriptions.',
    capabilities: [
      'A preview, to the paisa, of what a mid-month plan change will cost',
      'A record of every subscription change, so monthly revenue can be traced rather than recalculated',
      'Per-school limits on top of the plan',
      'Pause and resume, distinct from suspend',
      'Switch auto-renew on or off, and a queue of renewals to invoice',
      'Reporting on schools lost and schools that grew',
    ],
    spec: 'docs/architecture/super-admin/03-subscriptions.md',
  },
  // Invoices and payments are built. Subscription invoices generate
  // automatically on each school's own monthly / half-yearly / yearly cadence,
  // gaplessly numbered per financial year, GST-split by place of supply, and
  // immutable once issued (migration 0582). What remains here is what is still
  // deferred, rendered under the working screen so the page is honest about its
  // own edges.
  billing: {
    title: 'Billing',
    summary: 'Still to come in billing.',
    capabilities: [
      'Applying a credit note to a future invoice, or refunding it to source (issuing one is built)',
      'Reminders that escalate on their own timer (the board, manual chases and auto-suspend are built)',
      'Checking a GST number, and the GSTR-1 return as a download',
      'Emailing the invoice PDF to the school on issue (downloading it is built)',
      'A daily check that what the payment gateway settled matches our own books',
      'Invoices in other currencies, at the exchange rate on the day',
    ],
    spec: 'docs/architecture/super-admin/04-billing.md',
  },
  // The subdomain editor is built — platform-wide list plus a per-tenant form.
  // What is listed here is what a real domains module still needs beyond one
  // column of one table.
  domains: {
    title: 'Domains',
    summary: 'Still to come in domains.',
    capabilities: [
      'A school\u2019s own web address, not only a name under ours',
      'Step-by-step DNS help, showing what is needed beside what is actually set',
      'Proof that the school owns the address — today nothing checks it even resolves',
      'HTTPS certificates issued and renewed on their own, with a warning before they lapse',
      'Changing the main address, with the old one forwarding to it',
      'A check on each address, and whether the change has spread yet',
    ],
    spec: 'docs/architecture/super-admin/05-domains.md',
  },
  // Built: issue, renew, suspend, resume and revoke; seats against the real
  // roll with a warn-or-block policy; the staged lapse (current, expiring,
  // grace, lapsed); and a full event history per licence.
  licenses: {
    title: 'Licenses',
    summary: 'Still to come in licences.',
    capabilities: [
      'Transferring a licence between schools — issue, renew, suspend and revoke are built',
      'A daily licence token the app can check by itself, with nothing to call',
      'Enforcement: the phases are computed and shown, but nothing is actually locked yet',
      'A licence certificate to print',
      'A history of activations per device, beside the change history that is built',
    ],
    spec: 'docs/architecture/super-admin/06-licenses.md',
  },
  // Built: flags with a stable percentage rollout, plan targeting, per-school
  // overrides carrying a reason and an end date, a kill switch, an answer to
  // "why does this school see this" straight from the resolver, and a stale
  // list. What remains is the targeting the spec wants beyond plan and name.
  features: {
    title: 'Features',
    summary: 'Still to come in features.',
    capabilities: [
      'Targeting by region, school size or tag — plan and a named list are built',
      'Scheduled rollouts that step themselves up over days',
      'A record of who flipped what, beyond the activity log\u2019s own entry',
      'Flag dependencies, so one cannot be on without another',
      'Reading the flag from the tenant app\u2019s own cache rather than per request',
    ],
    spec: 'docs/architecture/super-admin/07-features.md',
  },
  // The seller's legal identity, the GST rules and the service rate card are
  // built — 0620 gave each billable service its own rate, GST percentage and
  // HSN/SAC, and this screen is where they are set. Crucially it is also the
  // only way to set `home_state_code`, without which every invoice is taxed
  // IGST. What remains listed here is what is still deferred, rendered beneath
  // the working screen so the page is honest about its own edges.
  settings: {
    title: 'Platform settings',
    summary: 'Still to come in platform settings.',
    capabilities: [
      'Platform name, logo and brand — the legal identity on the invoice is built',
      'Email, SMS, push, payment, storage and AI providers with health and failover',
      'Secrets kept somewhere no query of ours can read them back',
      'A real test message through each provider, there and back',
      'Our own default message templates, in each language',
      'Maintenance windows for everyone, a region, or one school',
      'Price history on the rate card, so a rate change leaves signed orders alone by record as well as by copy',
    ],
    spec: 'docs/architecture/super-admin/08-platform-settings.md',
  },
  // Built: one queue worked in priority order, a first-reply target per
  // priority, internal notes that are structurally separate from replies (and
  // hidden from the tenant by RLS, not by the screen), assignment, and gapless
  // ticket references.
  //
  // The clock is WALL-CLOCK, not business hours — the pause while we wait on
  // the school is built (`pending_since`), the working-hours calendar is not,
  // and the screen says so rather than implying a calculation it is not doing.
  support: {
    title: 'Support desk',
    summary: 'Still to come in the support desk.',
    capabilities: [
      'A reply clock that runs in BUSINESS hours — today it is wall-clock, and says so',
      'Email and in-app intake — today a ticket is raised by an operator',
      'A side panel on each ticket: the school\u2019s plan, usage, billing and recent errors',
      'Escalation routes, ready-made replies, and asking the school how we did',
      'A help library for schools and for our own team',
      'The school\u2019s own view of its tickets — the RLS policy exists, the screen does not',
    ],
    spec: 'docs/architecture/super-admin/09-support-desk.md',
  },
  monitoring: {
    title: 'Health & errors',
    summary:
      'What is healthy, what is queued, what failed — with every figure naming where it came from.',
    capabilities: [
      'Real health figures from the database, the host and each provider',
      '"Unknown" shown honestly for anything we cannot actually measure',
      'How much is queued, how long the oldest item has waited, and what failed outright',
      'An alarm for a scheduled job that never starts',
      'Errors grouped by cause, with how many schools each one hit',
      'Declaring an incident, posting updates, raising alerts, and who is on call',
    ],
    spec: 'docs/architecture/super-admin/11-system-monitoring.md',
  },
  // Built: composing, six audience rules, the recipient count and SMS cost
  // shown BEFORE sending (from the send's own query), a separate `approve`
  // grant to fire it, and a per-school delivery log.
  //
  // DELIVERY IS NOT. The rows are recorded and nothing hands them to a
  // provider — the platform already has a dispatcher with its own outbox and
  // retry policy, and a second one here would be a second idea of what a
  // bounce means. Wiring the two together is the first line below.
  notifications: {
    title: 'Notifications',
    summary: 'Still to come in notifications.',
    capabilities: [
      'Actually handing the recipients to the existing dispatcher — today they are recorded, not sent',
      'Automatic retries, and never writing again to an address that bounced or complained',
      'Provider references on each recipient row, beside the status that is built',
      'Scheduled sends firing on their own timer rather than being sent by hand',
      'An unsubscribe a school can act on itself',
    ],
    spec: 'docs/architecture/super-admin/13-notification-center.md',
  },
  // Revenue, growth, usage, the HSN/SAC summary and arrears ageing are built,
  // each with a CSV export. What remains is the BUILDER and the scheduling —
  // the parts that make it a module rather than five panels.
  reports: {
    title: 'Reports',
    summary: 'Still to come in reports.',
    capabilities: [
      'A report builder: choose the data, the columns, the filters and the totals — no code',
      'Excel and PDF beside the CSV each panel already exports, built in the background when large',
      'Scheduled delivery, including the monthly board pack',
      'Support, reliability and access reports — money, schools and usage are built',
      'A report shows only what the person running it is allowed to see',
      'Comparison against an arbitrary window, rather than the last twelve months',
    ],
    spec: 'docs/architecture/super-admin/12-reports.md',
  },
  // The audit screen is built: cross-tenant, operator-first, with the
  // field-level diff `log_audit` already computes. What is listed here is only
  // what is still missing from it, rendered beneath the working table so the
  // page is honest about its own edges.
  audit: {
    title: 'Activity log',
    summary: 'Still to come in audit.',
    capabilities: [
      'A tamper-proof log nobody on our side can edit — today it reads an ordinary table',
      'Device, browser and approximate location alongside the actor and IP already shown',
      'Recording who READ a school\u2019s credentials — today only changing them leaves a trace',
      'Signing in as a school user: a reason required, time-limited, shown in a banner, and stoppable',
      'Undo for the actions that can be undone, with a preview first',
      'Alerts when somebody reads a great deal at once, or works at odd hours',
    ],
    spec: 'docs/architecture/super-admin/10-audit-logs.md',
  },
  // The operator list and per-operator detail are built. What is listed here is
  // what is still missing, and the first two matter most: the roles below exist
  // in code and nothing enforces them yet.
  operators: {
    title: 'Console users',
    summary: 'Still to come in operator management.',
    capabilities: [
      'A proper table of console users, instead of an ordinary profile marked super_admin',
      'Roles that are actually enforced — today everyone here has the owner\u2019s powers',
      'Joining by invitation, with two-step sign-in required',
      'Asking for the password again before money, secrets, or signing in as somebody',
      'Signing somebody out remotely — today only deactivating the account ends access',
      'A review every quarter of who has access, with a record to keep',
    ],
    spec: 'docs/architecture/super-admin/14-user-management.md',
  },
  // Built: scoped, expiring, rate-limited API keys stored only as a hash;
  // allow and deny address rules; and a record of when each secret was last
  // changed against its interval. What remains is ENFORCEMENT — the rules and
  // limits are recorded here, and nothing reads them at the door yet.
  security: {
    title: 'Security',
    summary: 'Still to come in security.',
    capabilities: [
      'Enforcement: the keys, scopes, rate limits and address rules are recorded but nothing checks them at the door yet',
      'Locking out repeated guessing on each entry point',
      'The owner role always exempt from an allow list, so it cannot lock everyone out',
      'One button to shut down an account that has been compromised',
      'A panel that turns red the moment a database table is left unprotected',
      'Keys scoped to a subset of one school\u2019s data, rather than to the school',
    ],
    spec: 'docs/architecture/super-admin/15-security.md',
  },
};
