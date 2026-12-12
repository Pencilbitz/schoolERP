/**
 * A report-card or admission-form template is HTML that one user authors and
 * every other user's browser later renders. The sanitiser is the only thing
 * between the designer and stored XSS in the registrar's session.
 *
 * `sanitize-html@2.17.6` — the version installed — carries a published advisory
 * for a stored-XSS bypass through SVG SMIL animation and its scheme policy.
 * These cases exist to answer the question the advisory raises for THIS
 * configuration, which allows neither `svg` nor the SMIL elements, and to keep
 * answering it if the allow-list is ever widened.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';

const payloads: [string, string][] = [
  ['script tag', '<script>alert(1)</script>'],
  ['event handler', '<div onclick="alert(1)">x</div>'],
  ['img onerror', '<img src=x onerror=alert(1)>'],
  ['javascript: link', '<a href="javascript:alert(1)">x</a>'],
  ['mixed-case scheme', '<a href="JaVaScRiPt:alert(1)">x</a>'],
  ['scheme with a tab', '<a href="java\tscript:alert(1)">x</a>'],
  ['data: link', '<a href="data:text/html,<script>alert(1)</script>">x</a>'],
  ['svg script', '<svg><script>alert(1)</script></svg>'],
  ['svg SMIL animate', '<svg><a><animate attributeName="href" values="javascript:alert(1)"/></a></svg>'],
  ['svg SMIL set', '<svg><a><set attributeName="href" to="javascript:alert(1)"/></a></svg>'],
  ['SMIL URI list', '<svg><animate attributeName="href" values="javascript:alert(1);https://ok.example"/></svg>'],
  ['foreignObject', '<svg><foreignObject><iframe src="javascript:alert(1)"></iframe></foreignObject></svg>'],
  ['iframe', '<iframe src="javascript:alert(1)"></iframe>'],
  ['object', '<object data="javascript:alert(1)"></object>'],
  ['style breakout', '<style>a{}</style><script>alert(1)</script>'],
  ['base tag', '<base href="https://evil.example/">'],
  ['meta refresh', '<meta http-equiv="refresh" content="0;url=javascript:alert(1)">'],
  ['form action', '<form action="javascript:alert(1)"><button>x</button></form>'],
];

test('no template markup can carry script into another user\'s browser', () => {
  for (const [label, body] of payloads) {
    const out = sanitizeTemplateHtml(body);
    assert.ok(!/<script/i.test(out), `${label}: a script tag survived -> ${out}`);
    assert.ok(!/<svg/i.test(out), `${label}: an svg survived -> ${out}`);
    assert.ok(!/<(animate|set|iframe|object|embed|base|meta|form)\b/i.test(out),
      `${label}: a forbidden tag survived -> ${out}`);
    assert.ok(!/\son\w+\s*=/i.test(out), `${label}: an event handler survived -> ${out}`);
    assert.ok(!/javascript\s*:/i.test(out), `${label}: a javascript: scheme survived -> ${out}`);
  }
});

test('and a link may only carry a scheme a school needs', () => {
  for (const [, body] of payloads) {
    for (const [, href] of sanitizeTemplateHtml(body).matchAll(/href="([^"]*)"/gi)) {
      assert.match(href, /^(?:https?:|mailto:|tel:|#|\/|$)/i, `a bad href survived: ${href}`);
    }
  }
});

test('legitimate template markup is left alone', () => {
  const out = sanitizeTemplateHtml(
    '<table border="1"><tr><td style="width:40mm">{{student_name}}</td></tr></table>',
  );
  assert.match(out, /<table/);
  assert.match(out, /\{\{student_name\}\}/);
});
