import type { Metadata } from 'next';
import Link from 'next/link';

import { publicPageMetadata } from '@/lib/seo';

import { CONTACT_EMAIL, COMPANY } from '../contact';
import { Clause, LegalPage, Points } from '../legal';

export const metadata: Metadata = publicPageMetadata({
  path: '/terms',
  title: 'Terms of service · SchoolRadar',
  description:
    "Read the rules for using SchoolRadar, sending school messages and paying for the service.",
});

/**
 * ── Why the acceptable-use clause is the long one ──────────────────────────
 * Because it is the only clause that binds the party who can damage everybody
 * else. Schools share one mail account: a school that imports a bought list, or
 * keeps writing to addresses that bounce, raises the bounce rate on an account
 * every other school sends through, and a suspension takes them all down at
 * once. Clause 4 is what makes "we will cut you off before that happens" a term
 * rather than a surprise.
 */
export default function TermsPage() {
  return (
    <LegalPage
      title="Terms of service"
      updated="18 September 2026"
      intro={
        <p>
          These terms govern the use of SchoolRadar, operated by {COMPANY}. They are between us and
          the school that holds the subscription. Staff and parents use the platform under the
          school&apos;s account, and these terms apply to them through it.
        </p>
      }
    >
      <Clause heading="1. The service">
        <p>
          Schools use SchoolRadar online for admissions, attendance, fees, exams, buses, library records and messages. Parents can use it to see school updates. We update the service regularly.
        </p>
        <p>
          There is no public sign-up. A school is onboarded by {COMPANY}, and accounts exist only for
          that school&apos;s staff and for the parents and students of the school.
        </p>
      </Clause>

      <Clause heading="2. Accounts">
        <Points>
          <li>
            The school chooses who gets an account. It also chooses what each person can see and do.
          </li>
          <li>Keep your login details private. Do not share your account.</li>
          <li>
            If someone gets into an account without permission, the school must tell us quickly. We may block the account to keep it safe.
          </li>
        </Points>
      </Clause>

      <Clause heading="3. The school's data">
        <p>
          The records a school keeps on the platform remain the school&apos;s. We hold and process
          them on the school&apos;s instructions, as set out in the{' '}
          <Link className="text-emerald-300 underline underline-offset-4" href="/privacy">
            privacy policy
          </Link>
          , and we claim no ownership of them. On leaving, a school may have its data returned or
          deleted.
        </p>
      </Clause>

      <Clause heading="4. Rules for school messages">
        <p>
          Schools use SchoolRadar to send email and SMS. Follow these rules so all schools can keep sending messages.
        </p>
        <Points>
          <li>
            Message only your school&apos;s parents, guardians and staff. Use the email addresses and phone numbers they gave you. Do not use lists you bought, rented or collected from other websites.
          </li>
          <li>
            Send messages about school work, such as fees, attendance, results, notices and events. Do not send ads for other people or businesses.
          </li>
          <li>
            If someone asks you to stop sending messages, remove or block their address.
          </li>
          <li>
            Use an address your school controls. Do not send from another school&apos;s address.
          </li>
          <li>
            Keep contact details up to date. If you often send to addresses that no longer work, the email provider may stop your school from sending.
          </li>
        </Points>
        <p>
          We monitor bounce and complaint rates. Where a school&apos;s sending puts the platform at
          risk we will contact the school and, if necessary,{' '}
          <strong className="font-semibold text-slate-900">
            suspend its ability to send before the provider suspends everyone&apos;s
          </strong>
          . Addresses that hard-bounce, and addresses that complain, are suppressed automatically and
          cannot be sent to again.
        </p>
      </Clause>

      <Clause heading="5. Other rules for using SchoolRadar">
        <Points>
          <li>
            Follow the law when using SchoolRadar. Store only material you have the right to store.
          </li>
          <li>
            Do not try to open another school&apos;s records, test the service for weaknesses without our written permission, or stop it from working.
          </li>
          <li>
            Do not sell access, give someone else a licence to use it, or use it to serve another school.
          </li>
        </Points>
      </Clause>

      <Clause heading="6. Fees and payment">
        <p>
          The school agreement says how much the service costs, how long it lasts and how much notice the school must give. School fees paid by parents belong to the school. The payment provider sends them to the school&apos;s bank account. We do not hold the money or take a share unless the agreement says so.
        </p>
      </Clause>

      <Clause heading="7. When the service may be unavailable">
        <p>
          We try to keep SchoolRadar working at all times. We tell schools about planned work when we can. It may stop for a time if there is a fault, if a provider has a problem or if something outside our control happens.
        </p>
      </Clause>

      <Clause heading="8. Blocking an account or ending the service">
        <p>
          We may block an account if the school does not pay, breaks the rules in sections 4 or 5, or puts other schools at risk. In most cases we tell the school first and give it time to fix the problem. In an emergency we may act first. A school can end the service by giving the notice in its agreement. It can take its records with it.
        </p>
      </Clause>

      <Clause heading="9. Liability">
        <p>
          The platform records what a school enters. Decisions a school takes on those records — a
          fee demanded, a result published, a student marked absent — remain the school&apos;s. We are
          not liable for indirect or consequential loss, and our total liability is limited to the
          fees paid for the service in the twelve months before the claim. Nothing here limits
          liability that cannot be limited by law.
        </p>
      </Clause>

      <Clause heading="10. Changes">
        <p>
          If these terms change, we update the date above. We tell schools about important changes before they start.
        </p>
      </Clause>

      <Clause heading="11. Law">
        <p>
          These rules follow Indian law. If there is a legal dispute about these rules, it must go to a court in India.
        </p>
      </Clause>

      <Clause heading="12. Contact">
        <p>
          {COMPANY} —{' '}
          <a
            className="font-medium text-emerald-300 underline underline-offset-4"
            href={`mailto:${CONTACT_EMAIL}`}
          >
            {CONTACT_EMAIL}
          </a>
        </p>
      </Clause>
    </LegalPage>
  );
}
