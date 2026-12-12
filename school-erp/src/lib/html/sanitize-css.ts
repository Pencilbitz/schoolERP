import postcss, { type ChildNode, type Root } from 'postcss';

/**
 * Sanitising a `<style>` block inside a designed template.
 *
 * ── Why templates may carry a stylesheet at all ─────────────────────────────
 * Every printed card a school arrives with — the CBSE holistic progress card,
 * a competency report, anything with artwork behind it — is a stylesheet plus
 * classes. `class` was already on the attribute allow-list and `<style>` was
 * not, so a school could label its rows and then style none of them: the
 * markup survived and did nothing, which is worse than refusing it outright.
 *
 * ── Why a parser and not a regular expression ───────────────────────────────
 * This is a security boundary, and CSS has comments, strings, escapes and
 * nesting. `/url\((.*?)\)/` is defeated by `url(java\0073cript:…)`,
 * `url( "j" "s" )` and a comment in the middle of a token. postcss already
 * ships in this tree for Tailwind and is the parser the rest of the toolchain
 * trusts; hand-rolling one here is where the hole would be.
 *
 * ── What a stylesheet CANNOT do, and why that is enough ─────────────────────
 * No modern browser executes script from CSS: `expression()` died with IE, and
 * `javascript:` in `url()` is refused below in any case. So the two real risks
 * are (a) reaching OUT of the card to restyle the application around it, and
 * (b) fetching something external. Both are closed here:
 *
 *   - every selector is rewritten to sit under `.tpl-scope`, and the sanitiser
 *     wraps the document in that class itself, so a rule cannot select the
 *     app's own chrome. `body`, `html`, `:root` and `*` collapse INTO the
 *     scope rather than being prefixed by it, or they would still mean "the
 *     page".
 *   - `@import` and `@font-face` are dropped, and a `url()` may only be
 *     `https:` or a `data:image/` — so nothing is fetched from a third party
 *     and no request carries anything anywhere.
 *
 * Declarations go through the SAME property allow-list the inline `style`
 * attribute uses. One list, so a property safe in one place and refused in the
 * other cannot happen.
 */

/** The class the sanitiser wraps a styled document in, and scopes every rule to. */
export const CSS_SCOPE_CLASS = 'tpl-scope';

/**
 * At-rules that survive.
 *
 * `@media` because "print this differently on paper" is the whole point, and
 * its children are recursed into so their declarations are filtered too.
 *
 * `@page` is deliberately NOT here: it sizes the sheet, `documentSheet`
 * already writes one from the template's own `page_size`, and a second would
 * silently win or lose depending on order. `@import` and `@font-face` are
 * refused because both fetch from somewhere else.
 */
const ALLOWED_AT_RULES = new Set(['media']);

/**
 * What a `url()` may point at.
 *
 * `https` only — not `http`, because a card is printed from a page served over
 * https and a mixed-content image is a broken image anyway. `data:image/` for a
 * crest somebody pasted, matching what the `img` tag already allows.
 */
const SAFE_URL = /^(https:\/\/[^\s"')]+|data:image\/[a-z+]+;base64,[a-z0-9+/=]+)$/i;

/** Properties whose value may contain a `url()`. Everything else may not. */
const URL_PROPERTIES = new Set(['background', 'background-image', 'list-style-image']);

/**
 * Pull every `url(...)` out of a declaration value, whatever quoting it used.
 *
 * postcss has already normalised comments away by the time a declaration's
 * value is read, so this only has to cope with the three quotings CSS allows.
 */
function urlsIn(value: string): string[] {
  const found: string[] = [];
  const pattern = /url\(\s*(?:"([^"]*)"|'([^']*)'|([^)]*))\s*\)/gi;
  let match = pattern.exec(value);

  while (match) {
    found.push((match[1] ?? match[2] ?? match[3] ?? '').trim());
    match = pattern.exec(value);
  }

  return found;
}

/**
 * One selector, rewritten to live inside the card.
 *
 * A selector naming the document itself becomes the scope; anything else is
 * nested under it. `:root` is included because it is `html` by another name and
 * is exactly what somebody copying a modern stylesheet writes.
 */
function scopeSelector(selector: string): string | null {
  const trimmed = selector.trim();
  if (!trimmed) return null;

  /*
    A selector that escapes the document entirely. There is no sensible
    rewriting of `:has(body)` or an `@` inside a selector, so it is dropped
    rather than guessed at.
  */
  if (/[{}@]/.test(trimmed)) return null;

  const scope = `.${CSS_SCOPE_CLASS}`;

  /*
    Already scoped. Sanitisation runs on save AND on render, so a stylesheet
    stored by the first pass is parsed again by the second — and prefixing
    twice gives `.tpl-scope .tpl-scope .x`, which matches nothing and silently
    unstyles a card that was fine yesterday.
  */
  if (trimmed === scope || trimmed.startsWith(`${scope} `)) return trimmed;

  if (/^(html|body|:root|\*)$/i.test(trimmed)) return scope;

  // `body .x` and `html > .x` mean "inside the document", which IS the scope.
  const rooted = trimmed.replace(/^(html|body|:root)\b\s*>?\s*/i, '');
  return `${scope} ${rooted || ''}`.trim();
}

/** Every rule in a container, filtered in place. Returns false if nothing survived. */
function filterContainer(
  container: Root | ChildNode,
  isAllowedProperty: (property: string, value: string) => boolean,
): void {
  if (!('nodes' in container) || !container.nodes) return;

  for (const node of [...container.nodes]) {
    if (node.type === 'atrule') {
      if (!ALLOWED_AT_RULES.has(node.name.toLowerCase())) {
        node.remove();
        continue;
      }
      filterContainer(node, isAllowedProperty);
      if (!node.nodes || node.nodes.length === 0) node.remove();
      continue;
    }

    if (node.type === 'rule') {
      const selectors = node.selectors
        .map(scopeSelector)
        .filter((one): one is string => one !== null);

      if (selectors.length === 0) {
        node.remove();
        continue;
      }
      node.selectors = selectors;

      for (const decl of [...(node.nodes ?? [])]) {
        if (decl.type !== 'decl') {
          decl.remove();
          continue;
        }
        if (!isAllowedProperty(decl.prop.toLowerCase().trim(), decl.value)) decl.remove();
      }

      if (!node.nodes || node.nodes.length === 0) node.remove();
      continue;
    }

    /* Comments are harmless but carry no meaning once the rules are rewritten,
       and a stray declaration outside any rule is malformed input. */
    node.remove();
  }
}

export interface CssSanitizeResult {
  css: string;
  /** True when anything at all survived, so the caller knows to add the scope. */
  kept: boolean;
}

/**
 * Sanitise one stylesheet.
 *
 * `isAllowedProperty` is injected rather than imported so this module owns no
 * copy of the property list — `sanitize-template.ts` holds the single one and
 * passes its own check in.
 */
export function sanitizeTemplateCss(
  css: string,
  isAllowedProperty: (property: string, value: string) => boolean,
): CssSanitizeResult {
  if (!css || !css.trim()) return { css: '', kept: false };

  let root: Root;
  try {
    root = postcss.parse(css);
  } catch {
    /* Unparseable CSS is dropped whole. A stylesheet the parser cannot read is
       one nothing downstream can reason about, and "most of your styles" is not
       a state worth shipping to a printer. */
    return { css: '', kept: false };
  }

  const guarded = (property: string, value: string) => {
    // A url() anywhere it is not expected is refused outright, before the
    // property list gets a say.
    const urls = urlsIn(value);
    if (urls.length > 0) {
      if (!URL_PROPERTIES.has(property)) return false;
      if (!urls.every((one) => SAFE_URL.test(one))) return false;
    }
    return isAllowedProperty(property, value);
  };

  filterContainer(root, guarded);

  const out = root.toString().trim();
  return { css: out, kept: out.length > 0 };
}
