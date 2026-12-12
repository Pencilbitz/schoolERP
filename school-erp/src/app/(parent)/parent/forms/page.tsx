import type { Metadata } from 'next';

import { ClipboardList, TriangleAlert } from '@/components/icons';
import { Card, CardContent } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { PreviewNotice } from '@/features/parents/portal-states';
import { requireParentPage } from '@/lib/auth/parent-session';
import { createClient } from '@/lib/supabase/server';
import { formatDate } from '@/lib/format';
import { FamilyFormsBrowser } from './forms-browser';

export const metadata: Metadata = { title: 'Forms' };

/**
 * The one line under a form's title.
 *
 * ── Why "This form is closed" was not enough ──────────────────────────────
 * It was printed over two facts that are not the same news. One is "you
 * answered, and then it shut" — settled, nothing owed. The other is "it shut
 * and your answer never went in", which on the demo tenant is live and silent:
 * "Annual Day — seats and consent" closed on 16 September with no response row
 * for this child at all, and the card said the same five words it says about a
 * form that was completed.
 *
 * ── Said in the passive, and never "you did not reply" ────────────────────
 * A school can close a form early, so a missing answer is not proof a family
 * ignored it. Blaming a parent for a question that was withdrawn is worse than
 * saying nothing, and "the school is no longer collecting answers" is true in
 * both cases.
 */
function formStatusLine(
  item: {
    submitted: boolean;
    open: boolean;
    pending: boolean;
    missed: boolean;
    opens_on: string | null;
    closes_on: string | null;
    response?: { submitted_at: string | null } | undefined;
  },
): string {
  if (item.submitted) {
    return item.response?.submitted_at
      ? `You answered this on ${formatDate(item.response.submitted_at)}.`
      : 'You have answered this.';
  }
  if (item.pending && item.opens_on) {
    return `You can answer this from ${formatDate(item.opens_on)}.`;
  }
  if (item.open) {
    return item.closes_on
      ? `Please answer by ${formatDate(item.closes_on)}.`
      : 'There is no last date for this one.';
  }
  /* Shut, with nothing from this family. */
  return item.closes_on
    ? `The school stopped collecting answers on ${formatDate(item.closes_on)}.`
    : 'The school is no longer collecting answers to this.';
}

/**
 * The forms this child has been asked to fill in.
 *
 * No audience filter in the query: 0308's SELECT policy already narrows
 * `parent_forms` to forms issued to a child of this login, so what comes back
 * is what this family may see. The `recipients` read below is only to work out
 * WHICH child — a parent with two children can be issued the same form twice
 * and must answer it once per child.
 */
export default async function ParentFormsPage() {
  const session = await requireParentPage('parent_forms');
  const child = session.activeChild;

  if (!child) {
    return (
      <>
        <PageHeader title="Forms" description="Open a form from the school and send your answers." />
        <PreviewNotice what="forms" />
      </>
    );
  }

  const supabase = await createClient();

  const { data: recipients } = await supabase
    .from('parent_form_recipients')
    .select('form_id')
    .eq('student_id', child.id);

  const formIds = (recipients ?? []).map((row) => row.form_id);

  const [{ data: forms }, { data: responses }] = await Promise.all([
    formIds.length
      ? supabase
          .from('parent_forms')
          .select('id, title, description, status, opens_on, closes_on, published_at')
          .in('id', formIds)
          .order('published_at', { ascending: false, nullsFirst: false })
      : Promise.resolve({ data: [] as { id: string; title: string; description: string | null; status: string; opens_on: string | null; closes_on: string | null; published_at: string | null }[] }),
    supabase
      .from('parent_form_responses')
      .select('form_id, status, submitted_at')
      .eq('student_id', child.id),
  ]);

  const responseByForm = new Map((responses ?? []).map((row) => [row.form_id, row]));
  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

  /*
   * The same three clauses `parent_form_is_open()` applies, in the same order.
   *
   * 0308 created that function with the note that "four callers need the same
   * answer and they must not drift: the portal's list, the portal's form page,
   * the RLS write policies, and the submit action." This page is the first of
   * those callers and it HAD drifted — it tested `status` and `closes_on` and
   * never looked at `opens_on`, so a form the school had scheduled to open
   * next week was offered to the family today. (The RPC cannot be called per
   * row here without an N+1, which is why the clauses are mirrored rather than
   * asked.)
   */
  const items = (forms ?? []).map((form) => {
    const response = responseByForm.get(form.id);
    const open =
      form.status === 'published' &&
      (!form.opens_on || form.opens_on <= today) &&
      (!form.closes_on || form.closes_on >= today);
    const submitted = response?.status === 'submitted';
    return {
      ...form,
      response,
      open,
      submitted,
      /* Not yet started, as against shut. A form waiting for its opening date
         is a different sentence from one whose date has gone. */
      pending: form.status === 'published' && Boolean(form.opens_on && form.opens_on > today),
      /* Shut without an answer from this family. The page used to print "This
         form is closed" over this AND over a form they had answered, which are
         not the same news. */
      missed: !open && !submitted,
    };
  });

  /*
   * Needs an answer first, then anything still to come, then what is finished.
   *
   * The old sort was a single todo-first test, so with nothing outstanding the
   * list led with whatever had been published most recently — which on the
   * demo tenant is a form that closed five weeks ago and was never answered.
   * A page whose first card is a thing the family can no longer do reads as a
   * page of failures.
   */
  const rank = (i: (typeof items)[number]) => (i.open && !i.submitted ? 0 : i.pending ? 1 : i.submitted ? 2 : 3);
  items.sort((a, b) => rank(a) - rank(b));

  const outstanding = items.filter((i) => i.open && !i.submitted).length;

  return (
    <>
      <PageHeader
        title="Forms"
        description={`Questions the school has asked you about ${child.first_name}.`}
      />

      {items.length === 0 ? (
        <EmptyState
          icon={ClipboardList}
          title="Nothing to fill in"
          description="When the school asks you something, it appears here."
        />
      ) : (
        <div className="space-y-4">
          {/*
            No figure row.

            It was two `MetricTile`s, and on a family with nothing to do the
            first read "Waiting for you 0" directly above a banner that only
            renders when that figure is NON-zero — so the tile existed to
            announce the absence of the thing below it. The second counted
            forms "issued to Nitya", which is the office's word for a list the
            reader is looking at. Each card now says its own state, which is
            where a parent reads it.
          */}
          {outstanding > 0 && !session.isReadOnlyYear && (
            <Card className="border-warning/40 bg-warning/5 py-0">
              <CardContent className="flex items-start gap-2.5 px-4 py-3">
                <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
                <div>
                  <p className="text-sm font-medium">
                    {`${outstanding} form${outstanding === 1 ? '' : 's'} still needs your answer`}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    What you send goes straight to the school office.
                  </p>
                </div>
              </CardContent>
            </Card>
          )}

          <FamilyFormsBrowser
            items={items.map((item) => ({
              id: item.id,
              title: item.title,
              description: item.description,
              state: item.submitted ? 'submitted' : item.open ? 'open' : item.pending ? 'pending' : 'missed',
              statusLine: formStatusLine(item),
            }))}
          />
        </div>
      )}
    </>
  );
}
