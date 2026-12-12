/**
 * Light formatting for a campaign body.
 *
 * ── Why this is not a rich-text editor ────────────────────────────────────
 * The obvious build is `contentEditable` plus `document.execCommand`, which
 * gives a WYSIWYG toolbar in an afternoon and stores HTML. Storing HTML from a
 * text box is the part that does not survive contact with this application:
 * the body is rendered into an email AND into the parent portal, so anything a
 * staff member can type becomes markup running in a parent's browser. Making
 * that safe means an allowlist sanitiser — security-critical code, written from
 * scratch, on a path where a mistake is silent.
 *
 * So HTML is never accepted. It is GENERATED, from plain text, by this file.
 * Everything is escaped first and the markers below are applied afterwards to
 * the already-escaped string, which means there is no input that can produce a
 * tag this module did not write. That property is what the tests assert.
 *
 * ── Why the grammar is this small ─────────────────────────────────────────
 * A campaign body is also an SMS. Every marker has to read acceptably as PLAIN
 * TEXT, because that is exactly what a parent on SMS receives — `**Sports Day**`
 * is mildly noisy but legible, whereas a table or a colour is nonsense. The
 * grammar stops where legibility as plain text stops.
 *
 * This module is deliberately free of `server-only`: the composer previews with
 * it and the mailer sends with it, and a preview that disagreed with the sent
 * mail would be worse than no preview.
 */

export interface Marker {
  label: string;
  /** What wraps or prefixes the selection. */
  wrap?: [string, string];
  prefix?: string;
  hint: string;
}

/** What the composer's toolbar offers, and what each one produces. */
export const MARKERS: Record<string, Marker> = {
  bold: { label: 'Bold', wrap: ['**', '**'], hint: '**bold**' },
  italic: { label: 'Italic', wrap: ['_', '_'], hint: '_italic_' },
  bullet: { label: 'Bulleted list', prefix: '- ', hint: '- item' },
  number: { label: 'Numbered list', prefix: '1. ', hint: '1. item' },
  heading: { label: 'Heading', prefix: '## ', hint: '## Heading' },
  link: { label: 'Link', wrap: ['[', '](https://)'], hint: '[text](https://…)' },
};

/* -------------------------------------------------------------------------- */
/* Rendering                                                                  */
/* -------------------------------------------------------------------------- */

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * Only `http` and `https`.
 *
 * `javascript:` is the obvious one, but `data:` is the one people forget — a
 * `data:text/html` URL in an anchor is a script that runs on click. Anything
 * this cannot vouch for is rendered as TEXT rather than dropped, so a parent
 * still sees the address the school meant to send.
 */
function safeHref(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^https?:\/\/[^\s"'<>]+$/i.test(trimmed)) return null;
  return trimmed;
}

/** Inline markers, applied to an ALREADY-ESCAPED string. */
function inline(escaped: string): string {
  return (
    escaped
      // Links first: their label may itself be bold.
      .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (whole, label: string, href: string) => {
        const safe = safeHref(href);
        return safe ? `<a href="${safe}">${label}</a>` : whole;
      })
      .replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>')
      // Underscores only when they bound a word, so `first_name` survives.
      .replace(/(^|\s)_([^_\n]+)_(?=\s|$|[.,!?])/g, '$1<em>$2</em>')
  );
}

/**
 * The body as email HTML.
 *
 * Inline styles rather than a stylesheet: mail clients strip `<style>` blocks,
 * and Gmail's are the ones a school will actually be read in.
 */
export function renderEmailHtml(body: string): string {
  const lines = escapeHtml(body).split('\n');
  const out: string[] = [];
  let list: 'ul' | 'ol' | null = null;
  let paragraph: string[] = [];

  const closeParagraph = () => {
    if (paragraph.length > 0) {
      out.push(`<p style="margin:0 0 12px">${inline(paragraph.join('<br />'))}</p>`);
      paragraph = [];
    }
  };
  const closeList = () => {
    if (list) {
      out.push(`</${list}>`);
      list = null;
    }
  };

  for (const line of lines) {
    const bullet = /^[-*]\s+(.*)$/.exec(line);
    const numbered = /^\d+[.)]\s+(.*)$/.exec(line);
    const heading = /^#{1,3}\s+(.*)$/.exec(line);

    if (heading) {
      closeParagraph();
      closeList();
      out.push(
        `<h3 style="margin:16px 0 8px;font-size:16px">${inline(heading[1])}</h3>`,
      );
      continue;
    }

    if (bullet || numbered) {
      closeParagraph();
      const want = bullet ? 'ul' : 'ol';
      if (list !== want) {
        closeList();
        out.push(`<${want} style="margin:0 0 12px;padding-left:20px">`);
        list = want;
      }
      out.push(`<li>${inline((bullet ?? numbered)![1])}</li>`);
      continue;
    }

    closeList();
    if (line.trim() === '') closeParagraph();
    else paragraph.push(line);
  }

  closeParagraph();
  closeList();

  return out.join('');
}

/**
 * The body as it reaches a phone.
 *
 * Markers are STRIPPED rather than kept: `**Sports Day**` costs four characters
 * of a 160-character SMS to say something the plain word already says, and
 * those four characters are what pushes a message into a second part a school
 * pays for.
 */
export function renderPlainText(body: string): string {
  return body
    .replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (_whole, label: string, href: string) => {
      const safe = safeHref(href);
      // The URL is what a parent needs on a phone; the label is decoration.
      return safe ? `${label}: ${safe}` : label;
    })
    .replace(/\*\*([^*\n]+)\*\*/g, '$1')
    .replace(/(^|\s)_([^_\n]+)_(?=\s|$|[.,!?])/g, '$1$2')
    .replace(/^#{1,3}\s+/gm, '')
    .replace(/^[-*]\s+/gm, '• ');
}
