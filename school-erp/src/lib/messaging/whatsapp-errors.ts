/**
 * WhatsApp's refusal codes, in words a school office can act on.
 *
 * Meta's own text (kept in `message_log.error`) is written for developers —
 * "(#131047) Re-engagement message". The code is the reliable part, so it is
 * matched here and the original is still shown beneath. Codes from Meta's
 * Cloud API error reference; anything unlisted falls back to the original.
 */
const HELP: Record<string, string> = {
  '131026': 'This number is not on WhatsApp, or cannot receive messages from businesses. Send it by SMS instead.',
  '131047': 'More than 24 hours have passed since the parent last messaged the school. Only an approved template can be sent now.',
  '131049': 'WhatsApp held this back to protect the parent from too many business messages. Try again later, or use SMS.',
  '131050': 'The parent has turned off marketing messages from this business.',
  '131051': 'This kind of message cannot be sent on WhatsApp.',
  '131052': 'The file the parent sent could not be downloaded.',
  '131053': 'The file could not be uploaded to WhatsApp. Check its type and size.',
  '131021': 'A message cannot be sent to the sending number itself.',
  '131031': 'The WhatsApp account is locked. Contact Spring Edge.',
  '131042': 'There is a payment problem on the WhatsApp account. Contact Spring Edge.',
  '131056': 'Too many messages to this one number too quickly. Wait a little before sending again.',
  '132000': 'The template has a different number of blanks than were filled in.',
  '132001': 'The template does not exist in this language, or is not approved yet.',
  '132005': 'The filled-in template is too long.',
  '132007': 'The template wording breaks WhatsApp policy.',
  '132012': 'A blank in the template was filled in with the wrong kind of value.',
  '132015': 'The template is paused because of low quality. Fix or replace it.',
  '132016': 'The template is disabled because of low quality.',
  '130429': 'Too many messages per second. They will be retried.',
  '131048': 'Sending is limited because too many parents blocked or reported messages. Slow down and review the wording.',
  '368': 'The WhatsApp account is temporarily blocked for policy violations.',
  '190': 'The WhatsApp access key has expired or is wrong. Update it on the integrations screen.',
};

/** The code in an error like `400: (#131047) …` or `code 131026: …`. */
export function whatsappErrorCode(error: string | null | undefined): string | null {
  if (!error) return null;
  const match = /\(#(\d{3,6})\)|code (\d{3,6})/.exec(error);
  return match?.[1] ?? match?.[2] ?? null;
}

/** A sentence to show above the original error, or null when the code is unknown. */
export function whatsappFailureHelp(error: string | null | undefined): string | null {
  const code = whatsappErrorCode(error);
  return code ? HELP[code] ?? null : null;
}
