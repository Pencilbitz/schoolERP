/**
 * One merged document, cut into the sheets it will actually come out on.
 *
 * ── What a preview was showing before ──────────────────────────────────────
 * One white rectangle, `min-height` of an A4, growing downwards for ever. A
 * design with a page break in it — which every prospectus, every two-sided
 * application form and every card with a declaration on the back has — was
 * drawn as one impossibly long sheet with nothing marking where the paper
 * ends. So the questions a designer comes to this screen with, "is the
 * signature block on page two" and "how many sheets is this", had no answer on
 * the screen at all. They were answered at the printer.
 *
 * ── What is split on ───────────────────────────────────────────────────────
 * The break a design DECLARES — `page-break-after: always`, or its modern
 * spelling `break-after: page`. That is what the `page_break` asset writes,
 * what the print stylesheet honours, and what `pageAt` already counts to
 * resolve `$[page]`. One rule, so the sheet a designer is shown and the number
 * printed on it cannot disagree.
 *
 * ── What is deliberately NOT split on ──────────────────────────────────────
 * Overflow. Content that simply runs past the bottom of the paper is also a
 * new sheet at the printer, and re-flowing it here would mean reimplementing
 * the browser's own fragmentation — badly, and differently from the renderer
 * that makes the PDF. A preview that guesses where a table breaks and guesses
 * wrong is worse than one that does not guess: the designer would move a
 * signature block to fix a break that was never there.
 *
 * So overflow is MEASURED and SAID instead, by the component that has laid the
 * page out and can see it. See `DocumentCanvas`.
 *
 * ── Why the DOM and not a regex ────────────────────────────────────────────
 * Cutting a string at the right point means knowing where an element ends, and
 * that is exactly the thing a regex cannot be told. The browser already has a
 * parser, the preview is already in the browser, and the nodes are moved
 * rather than re-serialised from a pattern — so an `<input>` this document
 * grew in `fillablePreviewHtml` crosses the cut intact.
 */

/** A break as it is written in a `style` attribute, in either spelling. */
const BREAK_DECL = /(?:page-break-after|break-after)\s*:\s*(?:always|page)/i;

/**
 * A runaway guard, not a limit anyone should reach.
 *
 * Each cut removes the break it cut at, so the loop terminates on its own. This
 * exists because it walks a tree built from a string the school typed, and a
 * preview that hangs the tab is worse than one that stops counting at two
 * hundred sheets.
 */
const MAX_PAGES = 200;

function declaresBreak(element: Element): boolean {
  return BREAK_DECL.test(element.getAttribute('style') ?? '');
}

/** The first break anywhere in the subtree, at any depth. */
function findBreak(root: ParentNode): Element | null {
  for (const element of root.querySelectorAll('[style]')) {
    if (declaresBreak(element)) return element;
  }
  return null;
}

/**
 * Cut the tree at one element: everything up to and including it comes back as
 * a new container, and `root` is left holding the rest.
 *
 * ── Why the ancestors are cloned onto both halves ──────────────────────────
 * The break is almost never a top-level node. CKEditor inserts at the CARET,
 * so the Page break block lands inside whatever block the cursor was in — and
 * the whole design is usually wrapped in one `<div>` carrying the font besides.
 * Cutting only at the top level therefore never fired on a real design, which
 * is how the first version of this shipped a preview that showed one sheet for
 * a two-page form.
 *
 * So each ancestor between the root and the break is reproduced on the first
 * half, shallowly, and kept on the second. That is what the printer does with
 * a box fragmented across pages: the box exists on both sheets.
 *
 * It is not a perfect copy of fragmentation — a wrapper with a border gets a
 * whole border on each sheet, where `box-decoration-break: slice` would give
 * the top edge to the first and the bottom to the last. That is a wrong line
 * on a preview; not splitting at all was a wrong PAGE COUNT, which is the
 * thing somebody redesigns a form because of.
 */
function cutAt(root: Element, target: Element): Element {
  const head = root.ownerDocument.createElement('div');

  /* Root → … → target. Built upwards and reversed, because a node knows its
     parent and a parent does not know which child leads to the break. */
  const chain: Element[] = [];
  for (let node: Element | null = target; node && node !== root; node = node.parentElement) {
    chain.unshift(node);
  }

  let headParent: Element = head;
  let tailParent: Element = root;

  for (const node of chain) {
    // Everything before this node, at this level, belongs to the first half.
    for (const sibling of [...tailParent.childNodes]) {
      if (sibling === node) break;
      headParent.append(sibling);
    }

    if (node === target) {
      // The break element ends its page and travels with it.
      headParent.append(node);
      break;
    }

    // An ancestor: it has to exist on both sides of the cut.
    const reopened = node.cloneNode(false) as Element;
    headParent.append(reopened);
    headParent = reopened;
    tailParent = node;
  }

  return head;
}

/**
 * The document's sheets, in order. Always at least one.
 */
export function splitPages(html: string): string[] {
  // No browser (a server render, a test) and no break to find: one sheet, and
  // no parser needed to say so.
  if (typeof document === 'undefined' || !BREAK_DECL.test(html)) return [html];

  const rest = document.createElement('div');
  rest.innerHTML = html;

  const pages: string[] = [];

  for (let guard = 0; guard < MAX_PAGES; guard += 1) {
    const at = findBreak(rest);
    if (!at) break;
    pages.push(cutAt(rest, at).innerHTML);
  }

  pages.push(rest.innerHTML);

  /*
    A break written after the LAST block leaves an empty remainder behind it.
    The printer puts nothing on that sheet, so counting it would report one
    more page than comes out of the tray.

    Only the trailing one, and this is the whole of the rule — an empty page in
    the MIDDLE is a page. A break dropped at the top of a design gives a first
    sheet holding a header rule and nothing else, and that is genuinely what
    prints: it is the designer's own mistake, and a preview that quietly
    swallows it is a preview that hides the sheet they are about to waste. The
    first version of this filtered every blank page and therefore showed one
    sheet for exactly that two-page document.
  */
  while (pages.length > 1 && isBlank(pages[pages.length - 1])) pages.pop();

  return pages;
}

/** Nothing on the paper: no text, and nothing drawable either. */
function isBlank(page: string): boolean {
  const probe = document.createElement('div');
  probe.innerHTML = page;

  /* `textContent` first, then the things that print without saying anything —
     a ruled box, a crest, a signature cell. `trim()` treats a non-breaking
     space as whitespace, which is what the Page break block is padded with. */
  return (
    (probe.textContent ?? '').trim().length === 0 &&
    probe.querySelector('img, hr, td, th, svg') === null
  );
}
