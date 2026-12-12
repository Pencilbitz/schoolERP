/**
 * A message body is written by a person and rendered as HTML into an email.
 *
 * `renderEmailHtml` escapes the whole body FIRST and only then applies its own
 * markers, so the only tags in the output should be the ones it emits itself.
 * These payloads check that order has not been reversed — reversing it is the
 * single edit that would turn every notice into a script delivery mechanism.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { renderEmailHtml } from '@/features/communication/markup';

/** Everything the renderer is allowed to produce. */
const EMITTED = /<\/?(?:p|br|strong|em|ul|ol|li|h1|h2|h3|a)(?:\s[^>]*)?\/?>/gi;

/** What is left once the renderer's own tags are taken out. */
function foreignMarkup(html: string): string {
  return html.replace(EMITTED, '');
}

const payloads = [
  '<script>alert(1)</script>',
  '<img src=x onerror=alert(1)>',
  '[click](javascript:alert(1))',
  '[click](JaVaScRiPt:alert(1))',
  '[click](data:text/html,<script>alert(1)</script>)',
  '<a href="x" onmouseover="alert(1)">hi</a>',
  '**bold**<svg/onload=alert(1)>',
  '[x](http://ok.example" onclick="alert(1))',
  '<iframe src="//evil"></iframe>',
  '</p><script>alert(1)</script><p>',
];

test('a message body cannot smuggle a tag into the email', () => {
  for (const body of payloads) {
    const html = renderEmailHtml(body);
    const left = foreignMarkup(html);
    // Anything the author typed that looked like a tag must have become text.
    assert.ok(!left.includes('<'), `a tag survived: ${body} -> ${html}`);
  }
});

test('and no link may carry a scheme other than http(s)', () => {
  for (const body of payloads) {
    const html = renderEmailHtml(body);
    for (const [, href] of html.matchAll(/<a href="([^"]*)"/gi)) {
      assert.match(href, /^https?:\/\//i, `a bad href was emitted: ${body} -> ${href}`);
    }
  }
});

test('legitimate markup still renders', () => {
  const html = renderEmailHtml('**Fees due**\n\n[Pay now](https://school.example/pay)');
  assert.match(html, /<strong>Fees due<\/strong>/);
  assert.match(html, /<a href="https:\/\/school\.example\/pay">Pay now<\/a>/);
});
