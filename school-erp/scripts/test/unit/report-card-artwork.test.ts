/**
 * Pinned artwork on a report card — the compile contract, held still.
 *
 * ── The two promises under test ────────────────────────────────────────────
 * A card with NO pinned artwork must compile byte-for-byte as it did before
 * the feature existed. `htmlDivergedFromBlocks` compares stored bytes with a
 * fresh compile, so a single changed byte wakes every existing card up as
 * "hand-edited" and parks a warning on screens that were telling the truth
 * yesterday.
 *
 * A card WITH artwork must layer deterministically — backs under lifted flow
 * under fronts — inside a relative wrapper, and must survive the round trip:
 * `blocksFromHtml(compile(blocks))` hands back blocks that compile to the
 * same bytes, or opening the designer rewrites the card.
 */
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  blocksFromHtml,
  compileBlocks,
  isPlaced,
  starterCard,
  type CardBlock,
} from '@/features/templates/report-card-blocks';

const art = (over: Partial<CardBlock>): CardBlock => ({
  id: 'art-1',
  type: 'image',
  src: 'https://example.invalid/crest.png',
  width: 140,
  ...over,
});

test('a card without artwork compiles exactly as it always did', () => {
  const blocks = starterCard();
  const html = compileBlocks(blocks, null);

  assert.ok(!html.includes('position:relative'), 'no anchor without artwork');
  assert.ok(!html.includes('z-index'), 'no layers without artwork');

  // And a flow image does not count as artwork.
  const withFlowImage = [...blocks, art({ placement: 'flow' })];
  assert.ok(!compileBlocks(withFlowImage, null).includes('position:absolute'));
});

test('pinned artwork layers: back at 0, lifted flow at 1, front at 2', () => {
  const blocks = [
    ...starterCard(),
    art({ id: 'behind', placement: 'back', x: 10, y: 20 }),
    art({ id: 'over', placement: 'front', x: 60, y: 5 }),
  ];
  const html = compileBlocks(blocks, null);

  assert.ok(/^<div style="font-family:[^"]*position:relative">/.test(html), 'wrapper anchors');
  assert.ok(html.includes('left:10%;top:20%;width:140px;z-index:0"'), 'back sits at z 0');
  assert.ok(html.includes('left:60%;top:5%;width:140px;z-index:2"'), 'front sits at z 2');
  assert.ok(html.includes('position:relative;z-index:1"'), 'flow is lifted above the back');

  // Document order is the layer order: back, flow, front.
  const back = html.indexOf('data-block-id="behind"');
  const front = html.indexOf('data-block-id="over"');
  const flow = html.indexOf('position:relative;z-index:1"');
  assert.ok(back < flow && flow < front, 'back before flow before front');
});

test('the round trip is identity, placement included', () => {
  const blocks = [
    ...starterCard(),
    art({ id: 'behind', placement: 'back', x: 12.5, y: 33 }),
    art({ id: 'over', placement: 'front', x: 70, y: 2, width: 90 }),
  ];
  const compiled = compileBlocks(blocks, null);

  const reread = blocksFromHtml(compiled, blocks, null);
  assert.ok(reread, 'the reader hands blocks back');

  const again = compileBlocks(reread as CardBlock[], null);
  assert.equal(again, compiled, 'reopening the designer must not rewrite the card');

  const behind = (reread as CardBlock[]).find((block) => block.id === 'behind');
  assert.equal(behind?.placement, 'back');
  assert.equal(behind?.x, 12.5);
  assert.equal(behind?.y, 33);
});

test('coordinates are clamped to the page neighbourhood', () => {
  const html = compileBlocks(
    [...starterCard(), art({ placement: 'front', x: 9999, y: -9999 })],
    null,
  );
  assert.ok(html.includes('left:200%;top:-20%;'), 'bleed is bounded');
});

test('isPlaced is the one definition of artwork', () => {
  assert.ok(isPlaced(art({ placement: 'front' })));
  assert.ok(isPlaced(art({ placement: 'back' })));
  assert.ok(!isPlaced(art({ placement: 'flow' })));
  assert.ok(!isPlaced(art({})));
  assert.ok(!isPlaced({ id: 'x', type: 'spacer', placement: 'front' } as CardBlock));
});

test('artwork survives another editor’s re-serialisation, moves included', () => {
  const blocks = [...starterCard(), art({ id: 'pin', placement: 'front', x: 8, y: 8 })];
  const compiled = compileBlocks(blocks, null);

  /*
    What CKEditor does to markup it merely passes through: spaces after each
    style declaration, unquoted-then-requoted attributes in another order, no
    self-closing slash — and, here, a position actually CHANGED by hand.
  */
  const region = /<div data-block-id="pin"[^>]*>[\s\S]*?<\/div>/.exec(compiled);
  assert.ok(region, 'the pinned region exists');
  const reserialised = compiled.replace(
    region![0],
    `<div data-block-id="pin" data-block-type="image" style="position: absolute; left: 41.5%; top: 12%; width: 96px; z-index: 2;">` +
      `<img style="width:100%;" alt="" src="https://example.invalid/crest.png"></div>`,
  );

  const reread = blocksFromHtml(reserialised, blocks, null) as CardBlock[];
  const pin = reread.find((block) => block.id === 'pin');

  assert.equal(pin?.type, 'image', 'still an image block, not a raw carry');
  assert.equal(pin?.placement, 'front');
  assert.equal(pin?.x, 41.5, 'the hand-moved position is the new pin');
  assert.equal(pin?.y, 12);
  assert.equal(pin?.width, 96);
});

test('a region that stopped being one image falls to the raw carry, whole', () => {
  const blocks = [...starterCard(), art({ id: 'pin', placement: 'front', x: 8, y: 8 })];
  const compiled = compileBlocks(blocks, null);

  const region = /<div data-block-id="pin"[^>]*>[\s\S]*?<\/div>/.exec(compiled);
  const rebuilt = compiled.replace(
    region![0],
    `<div data-block-id="pin" data-block-type="image" style="position:absolute;left:8%;top:8%;width:140px;z-index:2;">` +
      `<img src="https://example.invalid/crest.png" style="width:100%;" /><p>a caption typed by hand</p></div>`,
  );

  const reread = blocksFromHtml(rebuilt, blocks, null) as CardBlock[];
  const pin = reread.find((block) => block.id === 'pin') ?? reread.find((block) => block.type === 'raw' && (block.html ?? '').includes('a caption typed by hand'));

  assert.ok(pin, 'the region is still there');
  assert.equal(pin?.type, 'raw', 'richer markup is carried, not pretended at');
  assert.ok((pin?.html ?? '').includes('position:absolute'), 'carried WHOLE — wrapper included, so nothing unpins');
});

test('a loose carry never reuses a saved carry’s name', () => {
  /*
    A region the reader cannot attribute is carried as `raw-N`, counted from
    zero — and a carry from an earlier read gets SAVED under that name. On the
    next read the stored `raw-1` and the newly loose region collided, and React
    drops duplicate keys: a row vanished from the layer list, and with it the
    markup on the next save.
  */
  const blocks: CardBlock[] = [
    ...starterCard(),
    { id: 'raw-1', type: 'raw', html: '<p>an earlier carry, saved under this name</p>' },
  ];
  const stored =
    compileBlocks(blocks, null) +
    '<div data-block-id="ghost" data-block-type="text"><p>typed outside the designer</p></div>';

  const reread = blocksFromHtml(stored, blocks, null) as CardBlock[];
  assert.ok(reread, 'the reader hands blocks back');

  const ids = reread.map((block) => block.id);
  assert.equal(new Set(ids).size, ids.length, `every id unique: ${ids.join(', ')}`);
  assert.ok(
    reread.some((block) => (block.html ?? '').includes('typed outside the designer')),
    'the loose region is still carried',
  );
});
