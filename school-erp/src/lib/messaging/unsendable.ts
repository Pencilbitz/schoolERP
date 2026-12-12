/**
 * Why a campaign could not be sent, as a sentence.
 *
 * Its own file because it is pure and `send.ts` is not: that module reaches the
 * database and the provider SDKs on import, so nothing in it can be unit
 * tested. The rule this encodes -- which of three different problems a school
 * actually has -- is exactly the kind worth a test, and it had none while the
 * product told every school the same wrong thing.
 */

/**
 * Why each channel is or is not live, rather than merely whether it is.
 *
 * Server-side by intent. It names none of the provider, host or key, so it
 * carries no credential -- but `configuredChannels` remains the boolean shape
 * that may cross to a browser, and this one has no reason to.
 */
export type ChannelReadiness = 'on' | 'off' | 'no-provider' | 'no-identity';

export type MessageChannelKey = 'sms' | 'email' | 'whatsapp';

/**
 * Why a campaign reached nobody, in the words of the thing that has to change.
 *
 * A school's first campaign used to fail with "SMS and email are both switched
 * off for this school", whichever of three different problems it had hit:
 * nothing is registered, something is registered and turned off, or the
 * platform account is available but the school has not said who the message is
 * from. Only the middle one is a switch. The other two sent an administrator to
 * a toggle that was already in the right position.
 */
export function unsendableReason(
  readiness: Record<MessageChannelKey, ChannelReadiness>,
  /**
   * Which channels the campaign was actually going to use.
   *
   * A campaign sent by SMS and email must not be explained by WhatsApp, and an
   * admission message -- which really does offer all three -- must not have its
   * WhatsApp problem silently dropped. The caller knows which it is; this
   * function should not guess.
   */
  channels: readonly MessageChannelKey[] = ['sms', 'email'],
): string {
  const beaten = channels.filter((c) => readiness[c] !== 'on');
  if (beaten.length === 0) return 'Nothing could be sent.';

  /*
   * Two spellings, because one of these is an initialism.
   *
   * `name` starts a sentence; `mid` sits inside one. Lower-casing the whole
   * list to build the mid-sentence form turned SMS into "sms", which reads as
   * a typo on the first screen a new school sees.
   */
  const name = { sms: 'SMS', email: 'Email', whatsapp: 'WhatsApp' } as const;
  const mid = { sms: 'SMS', email: 'email', whatsapp: 'WhatsApp' } as const;
  const plural = beaten.length > 1;
  const listed = beaten.map((c) => mid[c]);
  const subject = plural
    ? `${listed.slice(0, -1).join(', ')} and ${listed[listed.length - 1]}`
    : name[beaten[0]];
  const both = plural;

  /* All beaten the same way: one sentence naming that way. */
  const reasons = new Set(beaten.map((c) => readiness[c]));
  if (reasons.size === 1) {
    const [only] = [...reasons];
    if (only === 'off') {
      return `Nothing could be sent. ${subject} ${both ? 'are' : 'is'} switched off for this ` +
        `school — turn ${both ? 'a channel' : 'it'} on under Settings → Integrations.`;
    }
    if (only === 'no-provider') {
      return `Nothing could be sent. No ${subject} provider is set up for this ` +
        'school yet, and none is shared with it. Add one under Settings → Integrations before ' +
        'sending.';
    }
    return `Nothing could be sent. ${subject} ${both ? 'run' : 'runs'} on the shared account, ` +
      'which cannot say who the message is from. Set the school\'s SMS sender ID and reply ' +
      'address on its profile first.';
  }

  /* Beaten different ways: say which, per channel, rather than pick one. */
  const said = beaten.map((c) => {
    const why = {
      off: 'is switched off',
      'no-provider': 'has no provider set up',
      'no-identity': 'has no sender identity on the school profile',
    }[readiness[c] as Exclude<ChannelReadiness, 'on'>];
    return `${name[c]} ${why}`;
  });
  return `Nothing could be sent. ${said.join(', and ')}.`;
}