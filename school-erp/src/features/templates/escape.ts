/**
 * Merge values come from user data — escape before injecting into markup.
 *
 * `{` is escaped along with the HTML metacharacters, and that is not
 * decoration: rendering runs in several passes, so a value injected by an
 * early one is text a later one reads. A fee head named `{{amount_words}}`
 * would otherwise be substituted again on the way past — a school could make
 * one field print another field's contents by naming it carefully. `&#123;`
 * renders as `{`, so nothing about the printed page changes.
 *
 * `#` is deliberately NOT escaped. A directive is recognised only as
 * `#if`/`#foreach`/… followed by its own syntax, and it is resolved in a pass
 * that runs BEFORE any value is injected — so a value containing `#end` is
 * already past the only pass that would have read it. Escaping it would print
 * `&#35;` in the middle of any address with a house number in it.
 *
 * Lives in its own module because both `merge.ts` and `directives.ts` inject
 * values and must escape them identically. Two copies of this function is two
 * chances for one of them to miss a metacharacter.
 */
export function escapeMergeValue(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
    .replace(/\{/g, '&#123;');
}
