'use client';

import { Loader2 } from '@/components/icon-set';
import { useState } from 'react';

import { createClient } from '@/lib/supabase/client';

/**
 * Sign in with Google, for the SchoolRadar team only (0707).
 *
 * Schools still sign in with what their school issued them. This door is for
 * employees on a company Google account (eduorbiqtech.com, schoolradar.in) who
 * are also on the CRM's internal-staff list; `/auth/callback` refuses everybody
 * else, and the middleware signs out any session that slipped past it.
 *
 * If the provider is switched off in Supabase the button says so in a
 * sentence, because a hidden control sends somebody into this code and a clear
 * message sends them to Authentication → Providers, the one screen that fixes
 * it.
 */
export function GoogleButton({ className, label }: { className?: string; label?: string } = {}) {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function signInWithGoogle() {
    setPending(true);
    setError(null);

    const supabase = createClient();
    const { error: oauthError } = await supabase.auth.signInWithOAuth({
      provider: 'google',
      options: {
        redirectTo: `${window.location.origin}/auth/callback`,
        // Always show the account chooser: on a shared machine the last
        // person's Google account would otherwise sign the next one in.
        queryParams: { prompt: 'select_account' },
      },
    });

    if (oauthError) {
      const message = oauthError.message.toLowerCase();
      setError(
        message.includes('not enabled') || message.includes('provider')
          ? 'Google sign-in is not switched on yet. Ask the SchoolRadar admin to enable it.'
          : oauthError.message,
      );
      setPending(false);
    }
    // On success the browser is on its way to Google; `pending` stays set so
    // the button cannot be pressed twice.
  }

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={signInWithGoogle}
        disabled={pending}
        aria-label={label ?? 'SchoolRadar team: sign in with Google'}
        className={
          className ??
          "flex h-10 w-full items-center justify-center gap-2.5 rounded-lg border border-white/25 bg-white/5 text-sm font-medium text-white transition-colors hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-white/60 focus-visible:outline-none disabled:opacity-70"
        }
      >
        {pending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : <GoogleMark />}
        {label ?? (
          <>
            {/* "Team" alone on a phone, where it shares a row with the one-time
                code button; the aria-label keeps the full name for every size. */}
            <span className="sm:hidden">Team</span>
            <span className="hidden sm:inline">SchoolRadar team</span>
          </>
        )}
      </button>

      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  );
}

/** Google's mark, inline: no third-party request on a sign-in page. */
function GoogleMark() {
  return (
    <svg className="size-4" viewBox="0 0 48 48" aria-hidden focusable="false">
      <path
        fill="#EA4335"
        d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
      />
      <path
        fill="#4285F4"
        d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
      />
      <path
        fill="#FBBC05"
        d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24s.92 7.54 2.56 10.78l7.97-6.19z"
      />
      <path
        fill="#34A853"
        d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
      />
    </svg>
  );
}
