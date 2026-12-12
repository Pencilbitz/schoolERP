'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';

import { markNoticeRead } from '@/features/communication/notice-actions';
import { useTransition } from '@/hooks/use-transition';

import { NoticePost } from './notice-post';
import { ageOf, describeWhen } from './notice-when';

export interface NoticeItem {
  id: string;
  title: string;
  body: string;
  /**
   * The DATE the school sent it, on the school's own clock — 'YYYY-MM-DD'.
   *
   * Resolved by the page, not here, and deliberately not the raw
   * `timestamptz`. `sent_at` is an instant, and this is a client component, so
   * formatting it in the browser renders it in whatever zone the reader's
   * device is set to. It used to go through `formatDateTime`, which rendered
   * it in the SERVER's zone instead — and no TZ is configured in `.env.local`,
   * `vercel.json` or `next.config`, so a developer's machine said "6:52 AM"
   * and production said "1:22 AM" about the same row. For anything sent
   * between 18:30 and 23:59 UTC the two did not even agree on the DAY.
   *
   * A date, with no time of day: the minute a clerk pressed send is not a
   * fact any family has needed.
   */
  sentOn: string | null;
  audienceLabel: string;
  read: boolean;
  /**
   * The files the school put ON the notice, already signed by the page.
   *
   * ── Why the board had none ────────────────────────────────────────────────
   * The composer attaches up to five files to a campaign of ANY channel — the
   * paperclip is not gated on carriers — so `channel = 'notice'` takes them
   * too, and they land on `communications.attachments`. Nothing ever read them
   * back out: the board's RPC returns title, body, audience and `sent_at`, so
   * a school that posted the Annual Day circular as a PDF had published it to
   * nobody. The notice said "see the attached timetable" and there was nothing
   * on the page to see.
   *
   * 0608 put `attachments` on `portal_notice_board`, so BOTH portals now get
   * the manifest from the same cached board and sign it through the same
   * `signBoardAttachments` — the one-page-only arrangement this field was
   * first introduced under is gone.
   *
   * ── Why still optional ───────────────────────────────────────────────────
   * Most notices carry no file, and the absent case must render as a notice
   * with no paperclip rather than as an empty attachment strip. What it must
   * never be is a control with nothing behind it — the phone app draws an Open
   * button for an attachment it never loads, and pressing it raises a toast
   * and opens no file.
   *
   * Signed on the server, per request, and never stored: a signed URL expires,
   * and a cached one is a dead link on a notice a family opens next month.
   */
  attachments?: NoticeAttachment[];
  /** People who have opened it — `communication_reads`, one per person (0651). */
  views: number;
  /** People who have liked it (0651). */
  likes: number;
  /** Whether THIS reader has liked it. */
  liked: boolean;
}

/** One file on a notice: what to call it, and where this reader can fetch it. */
export interface NoticeAttachment {
  name: string;
  /** A signed URL for the private `communication-attachments` bucket. */
  url: string;
  /** Bytes, as the composer recorded them — 0 when the row never said. */
  size: number;
}

/**
 * How recent is recent.
 *
 * A fortnight, matching the boundary `/parent/calendar` already commits to, and
 * chosen over a month because a month boundary is an artefact: it makes the
 * 30th and the 1st strangers and reshuffles the whole board at midnight.
 */
const RECENT_DAYS = 14;


/**
 * The notice board a family sees.
 *
 * ── Why the component does no filtering ──────────────────────────────────
 * Because the question is settled before the rows reach it — but NOT, as this
 * comment used to say, by 0117's SELECT policy alone. That policy is a
 * CEILING: since 0319 its class arm is `any (iam.guardian_student_ids())`,
 * i.e. every child of this guardian, so on its own it would hand a family with
 * two children in different classes both boards merged into one. The narrowing
 * to ONE classroom is done by the ids the page passes to
 * `portal_notice_board`, and the rule for choosing them is written down in
 * `app/(parent)/parent/notices/notice-scope.ts` — read that before changing
 * any of this.
 *
 * Saying the scoping was somebody else's business is how a second client came
 * to scope it differently, and this component is shared by both portals, so
 * its comment is what anybody touching either board reads first.
 *
 * ── Why unread notices mark themselves ────────────────────────────────────
 * A parent opening the board has read what is on it. Making them press
 * something first would measure who presses buttons, not who was told — and
 * "who was told" is the only thing the read receipt is for.
 *
 * ── What a read receipt MEANS, stated once ────────────────────────────────
 * `communication_reads` is read by the office (0596 reports `read_at` per
 * person, beside who the notice was sent to), so what the stamp means has to
 * be one thing and not one thing per surface:
 *
 *  1. **Opening the board reads the whole board.** Every notice the reader can
 *     see is marked, because every body is rendered in the DOM — nothing is
 *     collapsed or paged away — so a notice marked read is a notice that was
 *     put in front of them. Recording only the row somebody tapped would make
 *     the receipt mean "which notice interested them", which is not the
 *     question the office is asking.
 *  2. **The FIRST stamp wins.** `markNoticeRead` upserts with
 *     `ignoreDuplicates: true` and writes no `read_at` of its own, so the
 *     column default stands and a second visit cannot move the date forward.
 *     The question is "when did they see it", not "when did they last look" —
 *     a receipt that creeps forward can never be used to show that a family
 *     was told before the trip, the exam or the fee deadline.
 *
 * There is no "mark unread" on this board, and that is deliberate: a receipt
 * records something that happened, and nothing a reader presses afterwards
 * un-happens it. A client that offers one must delete the row, not just clear
 * its own badge — otherwise the office and the family disagree about whether
 * the notice was ever seen.
 */
export function NoticeList({
  notices,
  today,
  basePath,
}: {
  notices: NoticeItem[];
  /** Where a notice opens on its own: '/parent/notices' or '/my/notices'. */
  basePath: string;
  /**
   * The school's today, as 'YYYY-MM-DD', from the page.
   *
   * Passed in rather than read here: a component that reads the clock during
   * its own render is impure, `react-hooks/purity` refuses it, and the two
   * renders either side of the read-receipt refresh below would disagree about
   * which notices are recent.
   */
  today: string;
}) {
  const router = useRouter();
  const [, start] = useTransition();

  /**
   * Which were new when this visit began.
   *
   * A lazy state initialiser, so it is computed once from the first render's
   * props and never again. The badges must not vanish the instant the read is
   * recorded — a parent opening the board should be able to see what was new
   * about it — and setting this inside the effect that records the read would
   * cascade a render for nothing.
   */
  const [wasUnread] = useState(
    () => new Set(notices.filter((notice) => !notice.read).map((notice) => notice.id)),
  );

  const pending = notices.filter((n) => !n.read).map((n) => n.id);
  const key = pending.join(',');

  useEffect(() => {
    if (key === '') return;
    start(async () => {
      for (const id of key.split(',')) await markNoticeRead(id);
      router.refresh();
    });
    // `key` is the identity of the unread set; `notices` is rebuilt every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  /*
   * Split by age, newest group first.
   *
   * The board arrives newest-first (0451 orders by `sent_at desc nulls last`)
   * and `filter` preserves that, so neither group is re-sorted — a second sort
   * here would be a second opinion about an order the server already settled.
   *
   * Nothing is hidden. "Earlier" is a rendered list with every notice in it
   * and every body in the DOM, which also keeps the read receipt below honest:
   * it marks the whole board read on view, so a notice it could not see would
   * be a notice marked read without being shown.
   */
  const recent = notices.filter((notice) => {
    const age = ageOf(notice, today);
    return age === null || age <= RECENT_DAYS;
  });
  const earlier = notices.filter((notice) => {
    const age = ageOf(notice, today);
    return age !== null && age > RECENT_DAYS;
  });

  return (
    <div className="space-y-5">
      <NoticeGroup
        items={recent}
        today={today}
        wasUnread={wasUnread}
        basePath={basePath}
        heading="New in the last two weeks"
        hint="The most recent is first."
      />
      <NoticeGroup
        items={earlier}
        today={today}
        wasUnread={wasUnread}
        basePath={basePath}
        heading="Older messages"
        hint="Still listed, but sent more than two weeks ago, so they may already have happened."
      />
    </div>
  );
}

/**
 * One dated group of the board.
 *
 * At module scope rather than inside `NoticeList`: a component declared during
 * render is a new type on every render, so React throws its subtree away and
 * rebuilds it each time — which here would mean the card state and the scroll
 * position resetting every time the read-receipt refresh lands.
 */
function NoticeGroup({
  items,
  today,
  wasUnread,
  basePath,
  heading,
  hint,
}: {
  items: NoticeItem[];
  today: string;
  wasUnread: Set<string>;
  basePath: string;
  heading: string;
  hint: string;
}) {
  if (items.length === 0) return null;

  return (
    <section className="space-y-3">
      <div>
        <h2 className="text-sm font-semibold">{heading}</h2>
        <p className="text-xs text-muted-foreground">{hint}</p>
      </div>
      {items.map((notice) => (
        <NoticePost
          key={notice.id}
          notice={notice}
          when={describeWhen(notice, ageOf(notice, today))}
          href={`${basePath}/${notice.id}`}
          fresh={wasUnread.has(notice.id)}
        />
      ))}
    </section>
  );
}

