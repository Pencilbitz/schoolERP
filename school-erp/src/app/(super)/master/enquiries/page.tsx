import { BadgeCheck, Download, Mail, MessageSquare, Phone, UserRoundCog } from '@/components/icons';
import { ConsolePageHeader } from '@/components/console/console-page';
import { StatStrip, type StatItem } from '@/components/console/stat-strip';
import { DECISION_MAKERS } from '@/features/marketing/designations';
import { listEnquiries } from '@/features/marketing/enquiries';
import { requireModule } from '@/lib/platform/auth';
import { formatDateTime, formatNumber } from '@/lib/format';

export const metadata = { title: 'Enquiries' };

/**
 * Demo enquiries from the public site.
 *
 * These arrive from a form that has no account behind it, so there is no tenant
 * to scope them to — they belong to the business rather than to any school,
 * which is why they live in the platform console and not in a school's own
 * screens.
 *
 * The page is deliberately read-only. Nothing here edits a lead, because the
 * reply happens on WhatsApp or the phone, and a half-maintained CRM is worse
 * than an honest list plus a spreadsheet.
 */
export default async function EnquiriesPage() {
  await requireModule('support', 'view');

  const rows = await listEnquiries();

  const today = new Date().toDateString();
  const todayCount = rows.filter(
    (row) => new Date(row.receivedAt).toDateString() === today,
  ).length;

  /*
    Who is asking, counted. A demo booked by a correspondent or a
    principal is a conversation that can end in a decision; one booked by a
    teacher is a conversation that has to be carried upstairs first. Both are
    worth having — the number exists so the person working the list knows which
    kind of call they are about to make, not to rank anybody.

    Enquiries saved before the role field existed carry no designation, so they
    count towards neither side rather than being guessed at.
  */
  const leadershipCount = rows.filter(
    (row) => row.designation && DECISION_MAKERS.includes(row.designation),
  ).length;

  const stats: StatItem[] = [
    { key: 'total', label: 'Enquiries', value: formatNumber(rows.length), icon: Mail },
    { key: 'today', label: 'Today', value: formatNumber(todayCount), tone: 'info' },
    {
      key: 'leadership',
      label: 'From a decision maker',
      value: formatNumber(leadershipCount),
      hint: 'A correspondent, principal or trustee — somebody who can say yes',
      icon: BadgeCheck,
      tone: 'success',
    },
    {
      key: 'email',
      label: 'Left an email',
      value: formatNumber(rows.filter((row) => row.email).length),
      hint: 'The rest left only a phone number',
    },
  ];

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        title="Enquiries"
        description="See demo requests from schools that have yet to apply. The newest requests appear first."
        actions={
          /*
            A plain anchor, not a button with a fetch behind it. The response is
            a file, and letting the browser navigate to it is what makes the
            download work everywhere — including the places a blob-and-click
            dance is blocked. `download` only hints the filename; the real one
            comes from the route's own content-disposition.
          */
          <a
            href="/master/enquiries/export"
            download
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-semibold text-white transition-colors hover:bg-emerald-500"
          >
            <Download aria-hidden className="size-4" />
            Download Excel
          </a>
        }
      />

      <StatStrip items={stats} />

      {rows.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 p-12 text-center">
          <p className="text-sm font-medium text-slate-700">No enquiries yet</p>
          <p className="mt-1 text-sm text-slate-500">
            Anything sent through “Book a demo” on the website appears here.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
          <table className="w-full min-w-[64rem] text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-left">
              <tr className="text-xs font-semibold tracking-wide text-slate-600 uppercase">
                <th className="px-4 py-3">Received</th>
                <th className="px-4 py-3">School</th>
                <th className="px-4 py-3">Contact</th>
                <th className="px-4 py-3">Role</th>
                <th className="px-4 py-3">Address</th>
                <th className="px-4 py-3">Remark</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.key} className="border-b border-slate-100 last:border-0">
                  <td className="px-4 py-3 align-top whitespace-nowrap text-slate-500">
                    {formatDateTime(row.receivedAt)}
                  </td>
                  <td className="px-4 py-3 align-top font-medium text-slate-900">{row.school}</td>
                  <td className="px-4 py-3 align-top">
                    <div className="text-slate-900">{row.person}</div>
                    <a
                      href={`tel:${row.phone.replace(/\s+/g, '')}`}
                      className="mt-1 inline-flex items-center gap-1.5 text-xs text-slate-600 hover:text-emerald-700"
                    >
                      <Phone aria-hidden className="size-3" />
                      {row.phone}
                    </a>
                    {row.email ? (
                      <a
                        href={`mailto:${row.email}`}
                        className="mt-1 flex items-center gap-1.5 text-xs text-slate-600 hover:text-emerald-700"
                      >
                        <Mail aria-hidden className="size-3" />
                        {row.email}
                      </a>
                    ) : null}
                  </td>
                  {/*
                    Its own column rather than a line under the name, because
                    this is the field the list is scanned BY — the operator is
                    looking for the principals in a page of thirty leads, and a
                    value buried inside a three-line contact cell cannot be
                    scanned down. The chip gives it an edge to find.
                  */}
                  <td className="px-4 py-3 align-top">
                    {row.designation ? (
                      <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-medium whitespace-nowrap text-emerald-700 ring-1 ring-emerald-600/15 ring-inset">
                        <UserRoundCog aria-hidden className="size-3" />
                        {row.designation}
                      </span>
                    ) : (
                      /* Written before the form asked. Not unknown — unasked. */
                      <span className="text-xs text-slate-400">Not asked</span>
                    )}
                  </td>
                  <td className="max-w-[16rem] px-4 py-3 align-top text-slate-600">
                    {row.address}
                  </td>
                  <td className="max-w-[22rem] px-4 py-3 align-top text-slate-600">
                    {row.remark ? (
                      <span className="flex gap-1.5">
                        <MessageSquare aria-hidden className="mt-0.5 size-3 shrink-0" />
                        {row.remark}
                      </span>
                    ) : (
                      <span className="text-slate-400">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
