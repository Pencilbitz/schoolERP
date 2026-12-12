import type { Metadata } from 'next';
import Link from 'next/link';

import { publicPageMetadata } from '@/lib/seo';

import { CONTACT_EMAIL, COMPANY } from '../contact';
import { Clause, LegalPage, Points } from '../legal';

export const metadata: Metadata = publicPageMetadata({
  path: '/privacy',
  title: 'Privacy policy · SchoolRadar',
  description:
    "See what records SchoolRadar keeps, who can see them and where they are stored.",
});

/**
 * ── Why the controller/processor split is the first thing stated ───────────
 * Because it is the fact that makes every other answer on this page correct or
 * wrong. A school decides what it records about its students and why; this
 * platform holds it and does as it is told. Someone asking to see or delete a
 * student's record is asking the school, and a policy that implied otherwise
 * would be promising something we cannot deliver without the school's word.
 *
 * ── Everything here is checkable ───────────────────────────────────────────
 * The hosting regions, the sub-processors and the email behaviour are all
 * statements about the running system rather than intentions. If a region moves
 * or a provider is swapped, this page is part of that change.
 */
export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy policy"
      updated="8 December 2026"
      intro={
        <p>
          SchoolRadar is operated by {COMPANY}. Schools use it to keep their records. Most personal details on the site belong to the school. This page says what we keep and why. It tells you who can see the records and who to ask for help.
        </p>
      }
    >
      <Clause heading="1. Who is responsible for the records">
        <p>
          The <strong className="font-semibold text-slate-900">school</strong> is in charge of its student, parent and staff records. It decides what to keep and why. Ask the school if you want to see, fix or delete a record.
        </p>
        <p>
          {COMPANY} is the <strong className="font-semibold text-slate-900">processor</strong>. We keep and use the records as the school asks, so SchoolRadar can work. We do not use the records for our own work. We do not sell them, rent them or use them for training.
        </p>
      </Clause>

      <Clause heading="2. What records we keep">
        <Points>
          <li>
            <strong className="font-semibold text-slate-900">Students</strong> — name, date of birth, class and admission number. We also keep guardian details, attendance, marks, fee details, bus stop, books borrowed and files the school adds.
          </li>
          <li>
            <strong className="font-semibold text-slate-900">Parents and guardians</strong> — name,
            relationship to the student, phone number, email address, and the postal address the
            school holds.
          </li>
          <li>
            <strong className="font-semibold text-slate-900">Staff</strong> — name, contact details, attendance and sign-in details. We also keep the job and salary records the school adds.
          </li>
          <li>
            <strong className="font-semibold text-slate-900">Payments</strong> — how much you paid, when you paid, how you paid and the payment reference. For online payments, the payment company handles the payment. We save the result only. We never keep your card or bank details.
          </li>
          <li>
            <strong className="font-semibold text-slate-900">Messages and files</strong> — chat messages, voice notes, photos and files that parents and staff send or upload. This includes documents a parent adds for a child, such as an Aadhaar card, birth certificate, transfer certificate or medical certificate, and proof added to a leave request.
          </li>
          <li>
            <strong className="font-semibold text-slate-900">Face attendance</strong> — only at schools that turn it on, and only for staff who agree. We keep three photos of the staff member&apos;s face and a reading made from them, which is a list of numbers. Each time they punch in or out with their face, a photo is taken and kept with that attendance record, even when the check does not pass. The reading is made on the phone or computer, and our server checks the match. We use face photos only to confirm attendance. We do not share them outside the school.
          </li>
          <li>
            <strong className="font-semibold text-slate-900">Location</strong> — only at schools that turn on the campus check. When a staff member punches in or out with their face, the app asks the phone for its location once and keeps it with that punch, so the school can see the punch was made on campus. The app does not track location at any other time or in the background.
          </li>
          <li>
            <strong className="font-semibold text-slate-900">Use of the service</strong> — when you sign in, which device you use and what errors happen. If the app hits an error, it sends us the error details, the app version and the phone&apos;s system version. We use this to keep accounts safe and find problems.
          </li>
        </Points>
      </Clause>

      <Clause heading="3. Where we get the records">
        <p>
          Parents share their details with the school when they apply or join. The school enters most details. Parents and staff also add some details themselves in the app or on the site, such as messages, voice notes, photos and documents. Staff who use face attendance add their own face photos.
        </p>
      </Clause>

      <Clause heading="4. Email, SMS and notifications">
        <p>
          Schools send messages only to their own staff and to parents and guardians of students at the school. These messages include fee receipts and reminders, absence notices, exam results, login details and school notices. SchoolRadar cannot send marketing emails.
        </p>
        <p>
          The school must confirm its email address before it can send email. If the address is missing or unconfirmed, SchoolRadar skips the email and keeps a record of that.
        </p>
        <p>
          To stop receiving messages, ask the school: it holds the record and can remove or suppress
          the address. An address that hard-bounces is suppressed automatically and is never written
          to again; a spam complaint suppresses the address for the school complained about. If a
          school does not act, write to{' '}
          <a
            className="font-medium text-emerald-300 underline underline-offset-4"
            href={`mailto:${CONTACT_EMAIL}`}
          >
            {CONTACT_EMAIL}
          </a>{' '}
          and we will suppress it ourselves.
        </p>
      </Clause>

      <Clause heading="5. Who helps us run SchoolRadar">
        <p>We use only the providers listed below.</p>
        <Points>
          <li>
            <strong className="font-semibold text-slate-900">Supabase</strong> — the database and
            sign-in, hosted in Mumbai, India.
          </li>
          <li>
            <strong className="font-semibold text-slate-900">Amazon Web Services</strong> — email
            delivery through Amazon SES, in the Mumbai (ap-south-1) region.
          </li>
          <li>
            <strong className="font-semibold text-slate-900">Vercel</strong> — application hosting,
            served from the Mumbai region.
          </li>
          <li>
            <strong className="font-semibold text-slate-900">Razorpay</strong> — online fee payments,
            where a school has enabled them.
          </li>
          <li>
            <strong className="font-semibold text-slate-900">An SMS gateway</strong> — where a school has
            enabled SMS. The school&apos;s own sender ID is used.
          </li>
          <li>
            <strong className="font-semibold text-slate-900">Google Firebase Cloud Messaging</strong> —
            delivers notifications to the mobile app. It gets a code for the phone and the
            notification&apos;s title and text. For a chat message, that is the sender&apos;s name and the
            start of the message. On an iPhone, Apple&apos;s notification service delivers it.
          </li>
        </Points>
        <p>
          Each company gets only the details it needs to do its work. We share records with others only when the law makes us do so.
        </p>
      </Clause>

      <Clause heading="6. Where we store records">
        <p>
          We keep the records, app and email account in Mumbai. The data stays in India during normal use. App notifications are the one exception: Google delivers them through its own servers, which may be outside India. A notification carries only its title and text, not the record behind it.
        </p>
      </Clause>

      <Clause heading="7. How we protect school records">
        <Points>
          <li>
            We keep each school&apos;s records apart from other schools&apos; records. The database checks which school can see each record.
          </li>
          <li>We use encryption to protect records when they are sent and while they are saved.</li>
          <li>
            The school chooses which pages each staff member can open. Parents can see only their own children.
          </li>
          <li>We store passwords in a form that we and the school cannot read.</li>
          <li>
            Face photos are kept in a private store. Only staff of the same school who look after attendance can open them.
          </li>
        </Points>
      </Clause>

      <Clause heading="8. How long we keep records">
        <p>
          We keep records while the school keeps them and has an agreement with us. Schools must keep student records for years after students leave. The school decides how long. If the school stops using SchoolRadar, we return or delete the records as the school asks.
        </p>
        <p>
          The school also sets how long face photos and punch locations are kept. Unless it chooses otherwise, that is one year. After that, they are deleted automatically overnight. A face registration is kept while the staff member keeps using it, and deleted once it has gone unused for that long.
        </p>
      </Clause>

      <Clause heading="9. Your rights">
        <p>
          You can ask to see the details we keep about you or your child. You can ask the school to fix them. You can also ask the school to delete details it is allowed to remove.{' '}
          <strong className="font-semibold text-slate-900">Ask the school first</strong> — it holds the
          record and can act immediately. If you cannot reach them, write to{' '}
          <a
            className="font-medium text-emerald-300 underline underline-offset-4"
            href={`mailto:${CONTACT_EMAIL}`}
          >
            {CONTACT_EMAIL}
          </a>{' '}
          and we will pass the request to the school and help them answer it.
        </p>
        <p>
          Staff choose whether to use face attendance. The app explains what is kept and asks for agreement first. A staff member can withdraw at any time from the Face attendance screen. The face reading is deleted at once, and the photos are deleted within a day. The phone asks for permission before the app uses its location, and you can turn that permission off in the phone&apos;s settings.
        </p>
      </Clause>

      <Clause heading="10. Children">
        <p>
          Schools ask us to keep student records. When a student signs in, they see their own record only. We use these details to help the school do its work. We do not build profiles of children or show them ads. Face attendance and the location check are for staff, not students.
        </p>
      </Clause>

      <Clause heading="11. Changes">
        <p>
          If this policy changes, we update the date above and tell schools. We tell schools about important changes before they start.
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
          . See also the{' '}
          <Link className="text-emerald-300 underline underline-offset-4" href="/terms">
            terms of service
          </Link>
          .
        </p>
      </Clause>
    </LegalPage>
  );
}
