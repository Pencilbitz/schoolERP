import {
  KEEPS_OWN_MESSAGE,
  RETRYABLE,
  toneOf,
  type FailureKind,
} from '@/lib/actions/failure';

/**
 * The words a failure is shown in — written twice, once for each reader.
 *
 * A member of staff and a parent are looking at the same fault and need
 * different sentences, and for one reason: **what they can do next is not the
 * same.** "Ask an administrator to grant it" is a route a clerk can walk and a
 * family cannot; "the school has been told automatically" is reassurance a
 * parent needs and a bursar would read as an evasion. The dashboard boundary
 * and the portal boundary already split their copy for exactly this reason
 * (see `(parent)/parent/error.tsx`); this is the same split applied to the
 * ~1,100 server actions that share one toast.
 *
 * Three rules hold every entry below together:
 *
 *  1. **Say whether anything was saved.** It is the first thing both readers
 *     want and the thing a red bar reading "Something went wrong" never said.
 *     A clerk who does not know whether a payment landed will key it again.
 *  2. **Never blame the reader for a defect.** `database`, `timeout` and
 *     `offline` all say, in so many words, that this was not something they
 *     did. `conflict` and `refused` do the opposite, because there the reader
 *     is the one holding the fix.
 *  3. **Name the next move, or say that there isn't one.** "Please try again"
 *     on a missing column is a lie that costs a clerk ten minutes.
 */

export type NoticeAudience = 'staff' | 'family';

export interface FailureNotice {
  /** Red for a breakage, amber for a rule. See `IS_RULE` in `./failure`. */
  tone: 'error' | 'warning';
  /** Four words or so, readable at a glance from across a counter. */
  title: string;
  /** What happened, and whether anything was saved. */
  body: string;
  /** What to do about it. Omitted only when there is genuinely nothing. */
  next?: string;
  /** Offer a "Try again" button — true only where a retry can succeed. */
  retry: boolean;
  /** The error-log row, quoted so a support call starts from a stack. */
  reference?: string;
}

interface Copy {
  title: string;
  body: string;
  next?: string;
}

/**
 * `staff` is the default and `family` overrides only what has to change — so a
 * copy edit cannot leave the portal quietly reading last month's sentence.
 */
const COPY: Record<FailureKind, { staff: Copy; family?: Partial<Copy> }> = {
  validation: {
    staff: {
      title: 'Check the highlighted fields',
      body: 'Some entries could not be accepted.',
      next: 'The fields needing attention are marked in red below.',
    },
  },

  conflict: {
    staff: {
      title: 'Already on file',
      body: 'Another record already uses that value, and this one has to be unique.',
      next: 'Change it, or open the record that already has it.',
    },
    family: {
      title: 'Already sent',
      body: 'This looks like something you have already submitted.',
      next: 'Check the list on this page before sending it again.',
    },
  },

  in_use: {
    staff: {
      title: 'Still in use',
      body: 'Other records point at this one, so it cannot be removed or renamed.',
      next: 'Reassign or delete those first — or archive this instead of deleting it.',
    },
    family: {
      body: 'This is linked to other school records, so it cannot be changed here.',
      next: 'The school office can change it for you.',
    },
  },

  range: {
    staff: {
      title: 'Outside the allowed range',
      body: 'One of the numbers or dates is outside what this screen accepts.',
      next: 'Check amounts, percentages and date order, then save again.',
    },
    family: {
      title: 'Check what you entered',
      body: 'One of the numbers or dates is outside what this form accepts.',
      next: 'Check the dates and amounts, then send again.',
    },
  },

  overlap: {
    staff: {
      title: 'Dates overlap',
      body: 'An existing record already covers part of that period.',
      next: 'Shorten the dates, or edit the record that covers them.',
    },
    family: {
      body: 'You already have something recorded for part of those dates.',
      next: 'Pick different dates, or check what is already there.',
    },
  },

  not_found: {
    staff: {
      title: 'No longer there',
      body: 'This record could not be found. It may have been deleted, or it may belong to another academic year.',
      next: 'Refresh the list, and check the year selector at the top.',
    },
    family: {
      body: 'This is no longer available.',
      next: 'Refresh the page — and check the year selector, in case it belongs to a different year.',
    },
  },

  /*
   * No `next` on purpose. A `P0001` guard already carries both halves — what it
   * refused and where to go instead — because `describeError` appends its HINT
   * ("Take the fee on the Fees tab, or switch the rule off under Settings →
   * Admission"). Anything added here would be a vaguer second opinion printed
   * underneath a specific one.
   */
  refused: {
    staff: { title: 'Cannot be done yet', body: '' },
    family: { title: 'Not possible right now' },
  },

  permission: {
    staff: {
      title: 'Not permitted for your role',
      body: 'Your account does not have access to this action.',
      next: 'An administrator can grant it under Settings → Roles.',
    },
    family: {
      title: 'Not available to you',
      body: 'This part of the portal is not open to your account.',
      next: 'Call the school office if you think it should be.',
    },
  },

  session: {
    staff: {
      title: 'You have been signed out',
      body: 'Your session expired, so this was not saved. Nothing you typed has been sent anywhere.',
      next: 'Sign in again in a new tab, then come back and repeat the last step.',
    },
    family: {
      body: 'You were signed out for security, so this was not sent.',
      next: 'Sign in again and repeat the last step.',
    },
  },

  offline: {
    staff: {
      title: 'No connection',
      body: 'The request never left this computer, so nothing was saved.',
      next: 'Check the network, then try again — it is safe to repeat.',
    },
    family: {
      body: 'Your phone or computer is not connected, so nothing was sent.',
      next: 'Reconnect and try again — it is safe to repeat.',
    },
  },

  /*
   * The only notice that admits it does not know. A cancelled statement can be
   * a write that committed and then lost its answer on the way back, so
   * "try again" without "check first" is how one receipt becomes two —
   * and this product has already paid for a duplicate write once
   * ([[receipt-allocations-fail-missing-column]]).
   */
  timeout: {
    staff: {
      title: 'The database did not answer',
      body: 'This took too long and was stopped. It may or may not have been saved.',
      next: 'Refresh and check whether it went through BEFORE trying again, so nothing is entered twice.',
    },
    family: {
      title: 'The school system did not answer',
      body: 'This took too long and was stopped. It may or may not have been sent.',
      next: 'Refresh the page and check before sending it again.',
    },
  },

  busy: {
    staff: {
      title: 'The system is busy',
      body: 'Too many people are saving at once, so this one was turned away. Nothing was saved.',
      next: 'Wait a few seconds and try again.',
    },
    family: {
      body: 'The school system is busy right now, so nothing was sent.',
      next: 'Wait a few seconds and try again.',
    },
  },

  database: {
    staff: {
      title: 'System fault on this screen',
      body: 'This is a fault on our side, not something you did, and nothing was saved. Trying again will not help.',
      next: 'It has been reported automatically. Quote the reference below when you raise it.',
    },
    family: {
      title: 'Something is broken on this page',
      body: 'This is not anything you did, and nothing was sent. Trying again will not help.',
      next: 'The school has been told automatically — there is nothing you need to send them.',
    },
  },

  storage: {
    staff: {
      title: 'The file could not be saved',
      body: 'The record was accepted but its file was not stored.',
      next: 'Check the file is under the size limit and in a supported format, then attach it again.',
    },
    family: {
      title: 'The file was not uploaded',
      body: 'Everything else was sent, but the file did not go with it.',
      next: 'Try a smaller file, or a photo instead of a scan.',
    },
  },

  unknown: {
    staff: {
      title: 'Something went wrong',
      body: 'This did not complete, and nothing was saved.',
      next: 'Try again. If it happens twice, it has been reported — quote the reference below.',
    },
    family: {
      body: 'This did not go through, and nothing was sent.',
      next: 'Try again in a moment. If it keeps happening, the school has already been told.',
    },
  },
};

/**
 * Turn a classified failure into the exact words one reader sees.
 *
 * `message` is the server's own sentence. It becomes the body only for the
 * kinds in `KEEPS_OWN_MESSAGE` — the rules, whose messages were written for a
 * human — and is dropped for the rest, where it names a constraint or a column
 * and is already in the error log where it is useful.
 */
export function noticeFor(input: {
  kind: FailureKind;
  message?: string | null;
  reference?: string | null;
  audience?: NoticeAudience;
}): FailureNotice {
  const { kind, message, reference } = input;
  const audience = input.audience ?? 'staff';

  const entry = COPY[kind] ?? COPY.unknown;
  const base = entry.staff;
  const copy: Copy = audience === 'family' ? { ...base, ...(entry.family ?? {}) } : base;

  const own = message?.trim();
  const keepsOwn = KEEPS_OWN_MESSAGE.has(kind) && !!own && !isPlaceholder(own);

  return {
    tone: toneOf(kind),
    title: copy.title,
    // A `refused` guard has no body of its own to fall back to, which is the
    // one case where an empty string would reach the screen.
    body: keepsOwn ? own : copy.body || own || 'This did not complete.',
    next: copy.next,
    retry: RETRYABLE.has(kind),
    ...(reference ? { reference: shortReference(reference) } : {}),
  };
}

/**
 * The sentences `describeError` produces when it has nothing better, and the
 * ones the old toast layer produced when IT had nothing better.
 *
 * Keeping one would print a placeholder under a title that already says more
 * than it does — "Something went wrong / Something went wrong. Please try
 * again." was the actual result the first time this ran.
 */
const PLACEHOLDERS = [
  /^something went wrong/i,
  /^operation failed/i,
  /^an unexpected error/i,
  /^unknown error/i,
  /^error$/i,
  /^failed$/i,
];

function isPlaceholder(message: string): boolean {
  return PLACEHOLDERS.some((pattern) => pattern.test(message));
}

/**
 * A uuid is 36 characters and nobody reads one down a phone line correctly.
 * The first segment is eight hex digits — enough to find the row at
 * /master/monitoring, short enough to say out loud.
 */
export function shortReference(id: string): string {
  return id.split('-')[0] ?? id;
}

/* -------------------------------------------------------------------------- */
/* Waiting                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * What a save that has not come back yet says about itself.
 *
 * This is the failure mode with no error at all, and it was the one with no
 * feedback whatsoever. Several fee actions in this product legitimately take
 * ten seconds ([[fee-actions-take-ten-seconds]]), and for those ten seconds the
 * screen said nothing: no bar, no toast, nothing. A clerk cannot tell that from
 * a hang, so they click Save again — and two clicks on a receipt is how this
 * project wrote two orphan allocations
 * ([[receipt-allocations-fail-missing-column]]).
 *
 * Two stages, because they say different things. At six seconds the honest
 * message is "still going, leave it alone". At twenty it is "this is abnormal,
 * here is how to check without double-keying".
 *
 * "Working", not "saving": the watchdog cannot tell a write from a read — a
 * class list loading on the fee counter is a server action too — and telling
 * a clerk who only opened a page that something is "still saving" is how they
 * come to think they changed something. Each stage is shown alongside the
 * `DIAGNOSIS` below once the connection has been checked.
 */
export const WAITING: Record<
  'slow' | 'very_slow',
  Record<NoticeAudience, { title: string; body: string }>
> = {
  slow: {
    staff: {
      title: 'Still working…',
      body: 'Keep this page open — do not click again.',
    },
    family: {
      title: 'Still working…',
      body: 'Keep this page open — do not tap again.',
    },
  },
  very_slow: {
    staff: {
      title: 'This is taking longer than usual',
      body: 'Nothing has been lost. If it does not finish shortly, refresh and check whether it went through before saving again.',
    },
    family: {
      title: 'This is taking longer than usual',
      body: 'Nothing has been lost. If it does not finish shortly, refresh the page and check before sending again.',
    },
  },
};

/** The banner while the device itself has no network. */
export const CONNECTION_LOST: Record<NoticeAudience, { title: string; body: string }> = {
  staff: {
    title: 'This computer is offline',
    body: 'Nothing can be saved until the connection is back. Anything you type stays on screen.',
  },
  family: {
    title: 'You are offline',
    body: 'Nothing can be sent until you are back online. Anything you have typed stays on screen.',
  },
};

/* -------------------------------------------------------------------------- */
/* Why it is slow                                                              */
/* -------------------------------------------------------------------------- */

/**
 * What the connection check found, once a request has run long.
 *
 * "The server has not answered yet" was true and useless: the person waiting
 * cannot act on it, because they cannot tell whether to check their own Wi-Fi,
 * wait for the school's database, or simply leave a big job running. The
 * watchdog now measures — one ping to the server for the internet, one trivial
 * query for the database (see `lib/network/connection-check`) — and says which.
 *
 *  - `offline`       the device itself reports no network.
 *  - `unreachable`   the server did not answer a ping at all.
 *  - `slow_internet` the server answered, but each round trip is slow.
 *  - `slow_database` the internet is fine; the database is slow or not answering.
 *  - `slow_server`   the internet is fine; the database could not be checked
 *                    from here, so all that can honestly be said is "server".
 *  - `busy_task`     the internet and the database are both fine — the job is big.
 *
 * Every reason blames the right thing and only that thing. Families are never
 * told about a "database" — to them it is "the school's end".
 */
export type SlowCause =
  | 'offline'
  | 'unreachable'
  | 'slow_internet'
  | 'slow_database'
  | 'slow_server'
  | 'busy_task';

export const DIAGNOSIS: Record<SlowCause, Record<NoticeAudience, { title: string; reason: string }>> = {
  offline: {
    staff: {
      title: 'No internet connection',
      reason: 'This computer has lost its network connection. Reconnect the Wi-Fi or cable — the request may still finish once it is back.',
    },
    family: {
      title: 'No internet connection',
      reason: 'Your phone or computer has lost its connection. Turn on Wi-Fi or mobile data — this may still finish once it is back.',
    },
  },
  unreachable: {
    staff: {
      title: 'Cannot reach the server',
      reason: 'Your internet connection looks down or very weak — the server did not answer a quick check. Check the Wi-Fi or network cable. If other websites open normally, the school server itself may be down: tell your administrator.',
    },
    family: {
      title: 'Cannot reach the school',
      reason: 'Your internet connection looks down or very weak. Check your Wi-Fi or mobile data, or move to where the signal is better.',
    },
  },
  slow_internet: {
    staff: {
      title: 'Your internet is slow',
      reason: 'The server is answering, but your connection is slow, so everything takes longer. The school system itself is fine.',
    },
    family: {
      title: 'Your internet is slow',
      reason: 'The school is answering, but your connection is slow, so this is taking longer. Wi-Fi or a better signal will help.',
    },
  },
  slow_database: {
    staff: {
      title: 'The database is slow right now',
      reason: 'Your internet is fine — the delay is in the school database, which is answering slowly. This is not caused by your computer.',
    },
    family: {
      title: 'The school system is slow right now',
      reason: 'Your internet is fine — the delay is at the school’s end, not on your phone or computer.',
    },
  },
  slow_server: {
    staff: {
      title: 'The server is slow right now',
      reason: 'Your internet is fine — the delay is on the school server. This is not caused by your computer.',
    },
    family: {
      title: 'The school system is slow right now',
      reason: 'Your internet is fine — the delay is at the school’s end, not on your phone or computer.',
    },
  },
  busy_task: {
    staff: {
      title: 'Still working on it',
      reason: 'Your internet and the database are both fine — this task just has a lot to process.',
    },
    family: {
      title: 'Still working on it',
      reason: 'Your internet is fine — this one just takes a little longer.',
    },
  },
};

/**
 * A request that FAILED in transit — the fetch itself rejected.
 *
 * This used to borrow the `timeout` notice, whose title is "The database did
 * not answer". That was the wrong culprit: a rejected fetch is the network
 * dropping, never the database — a slow database still sends an answer. Both
 * variants keep the one warning that matters, because a request that dies in
 * transit may have arrived: check before repeating it.
 *
 *  - `lost`         the server cannot be reached even now.
 *  - `interrupted`  the server answers again — the drop was a blip.
 */
export const CONNECTION_DROPPED: Record<
  'lost' | 'interrupted',
  Record<NoticeAudience, { title: string; body: string; next: string }>
> = {
  lost: {
    staff: {
      title: 'Internet connection lost',
      body: 'The connection dropped while this was being sent, so it may or may not have been saved.',
      next: 'Check the Wi-Fi or network cable. Once you are back online, refresh and check whether it went through BEFORE trying again.',
    },
    family: {
      title: 'Internet connection lost',
      body: 'Your connection dropped while this was being sent, so it may or may not have gone through.',
      next: 'Check your Wi-Fi or mobile data. Once you are back online, refresh the page and check before sending it again.',
    },
  },
  interrupted: {
    staff: {
      title: 'The connection was interrupted',
      body: 'The connection dropped for a moment while this was being sent, so it may or may not have been saved. It is working again now.',
      next: 'Refresh and check whether it went through BEFORE trying again, so nothing is entered twice.',
    },
    family: {
      title: 'The connection was interrupted',
      body: 'Your connection dropped for a moment while this was being sent, so it may or may not have gone through. It is working again now.',
      next: 'Refresh the page and check before sending it again.',
    },
  },
};

/**
 * What the watchdog says when a request DID get an answer, but not one the page
 * can use. The third case — the answer was the sign-in page — is the existing
 * `session` notice.
 *
 *  - `updated`  the server no longer has this action: the tab was opened before
 *               a deploy. Nothing ran. Reloading is the whole fix.
 *  - `garbled`  an error page came back instead of a result (a gateway timeout,
 *               an overloaded server). Worded for a read as much as a write,
 *               because the call may have been the page refreshing itself.
 */
export const ANSWER_UNUSABLE: Record<
  'updated' | 'garbled',
  Record<NoticeAudience, { title: string; body: string; next: string }>
> = {
  updated: {
    staff: {
      title: 'SchoolRadar has been updated',
      body: 'This page was opened before the update, so the server did not recognise the request. Nothing was saved.',
      next: 'Reload the page, then repeat the last step.',
    },
    family: {
      title: 'The app has been updated',
      body: 'This page was opened before the update, so nothing was sent.',
      next: 'Reload the page, then try again.',
    },
  },
  garbled: {
    staff: {
      title: 'The server did not answer properly',
      body: 'It sent back an error page instead of a result. If you were saving something, it may or may not have been saved.',
      next: 'Refresh and check whether it went through BEFORE trying again, so nothing is entered twice.',
    },
    family: {
      title: 'The school system did not answer properly',
      body: 'It sent back an error instead of a result. If you were sending something, it may or may not have gone through.',
      next: 'Refresh the page and check before sending it again.',
    },
  },
};
