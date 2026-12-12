/**
 * A very small .docx writer.
 *
 * A Word document is a zip of XML parts, and the subset needed for a report --
 * headings, paragraphs, bullets, tables, monospaced spans -- is small enough to
 * emit directly. `jszip` is already a dependency (the bulk-download paths use
 * it), so this adds nothing to install.
 *
 * Deliberately not a general library: it supports exactly the block kinds the
 * report uses, and anything it does not understand throws rather than being
 * silently dropped, because a report that quietly loses a section is worse than
 * one that fails to build.
 */
import JSZip from 'jszip';
import { writeFileSync } from 'node:fs';

const CONTROL_CHARS = new RegExp('[\\u0000-\\u0008\\u000B\\u000C\\u000E-\\u001F]', 'g');

const esc = (text) =>
  String(text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&apos;')
    // Word rejects the C0 control characters outright.
    .replace(CONTROL_CHARS, '');

/** One run of text, with optional bold / italic / monospace / colour. */
function run(text, options = {}) {
  const props = [];
  if (options.bold) props.push('<w:b/>');
  if (options.italic) props.push('<w:i/>');
  if (options.mono) props.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>');
  if (options.color) props.push(`<w:color w:val="${options.color}"/>`);
  if (options.size) props.push(`<w:sz w:val="${Math.round(options.size * 2)}"/>`);
  const rPr = props.length ? `<w:rPr>${props.join('')}</w:rPr>` : '';
  const parts = String(text).split('\n');
  return parts
    .map((line, i) => `<w:r>${rPr}${i ? '<w:br/>' : ''}<w:t xml:space="preserve">${esc(line)}</w:t></w:r>`)
    .join('');
}

/**
 * Inline markup: backticked code, and **bold**.
 *
 * Kept to two forms on purpose -- anything richer belongs in a real template,
 * and a half-implemented markdown parser in a report writer is a source of
 * silently mangled sentences.
 */
function runs(text, base = {}) {
  const out = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let last = 0;
  const source = String(text);
  for (const match of source.matchAll(pattern)) {
    if (match.index > last) out.push(run(source.slice(last, match.index), base));
    const token = match[0];
    if (token.startsWith('`')) out.push(run(token.slice(1, -1), { ...base, mono: true }));
    else out.push(run(token.slice(2, -2), { ...base, bold: true }));
    last = match.index + token.length;
  }
  if (last < source.length) out.push(run(source.slice(last), base));
  return out.join('');
}

const para = (content, { style, spacing = 120, indent } = {}) =>
  `<w:p><w:pPr>${style ? `<w:pStyle w:val="${style}"/>` : ''}` +
  `${indent ? `<w:ind w:left="${indent}"/>` : ''}` +
  `<w:spacing w:before="${spacing}" w:after="${spacing}"/></w:pPr>${content}</w:p>`;

function cell(content, { width, bold, fill, mono, size } = {}) {
  return (
    `<w:tc><w:tcPr>${width ? `<w:tcW w:w="${width}" w:type="dxa"/>` : ''}` +
    `${fill ? `<w:shd w:val="clear" w:fill="${fill}"/>` : ''}` +
    '<w:tcMar><w:top w:w="60" w:type="dxa"/><w:bottom w:w="60" w:type="dxa"/>' +
    '<w:left w:w="90" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tcMar></w:tcPr>' +
    `<w:p><w:pPr><w:spacing w:before="20" w:after="20"/></w:pPr>${runs(content, { bold, mono, size })}</w:p></w:tc>`
  );
}

function table(rows, { widths, headerFill = 'E8EDF3' } = {}) {
  const body = rows
    .map((row, r) =>
      `<w:tr>${row
        .map((text, c) =>
          cell(text, {
            width: widths?.[c],
            bold: r === 0,
            fill: r === 0 ? headerFill : undefined,
            size: 8,
          }),
        )
        .join('')}</w:tr>`,
    )
    .join('');
  return (
    '<w:tbl><w:tblPr><w:tblStyle w:val="TableGrid"/>' +
    '<w:tblW w:w="5000" w:type="pct"/>' +
    '<w:tblBorders>' +
    ['top', 'left', 'bottom', 'right', 'insideH', 'insideV']
      .map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="C6CFDA"/>`)
      .join('') +
    '</w:tblBorders></w:tblPr>' +
    body +
    '</w:tbl><w:p><w:pPr><w:spacing w:after="120"/></w:pPr></w:p>'
  );
}

/** The document body, from a list of blocks. */
export function blocks(list) {
  return list
    .map((block) => {
      switch (block.type) {
        case 'title':
          return para(run(block.text, { bold: true, size: 22 }), { spacing: 200 });
        case 'subtitle':
          return para(run(block.text, { italic: true, size: 11, color: '5A6672' }), { spacing: 60 });
        case 'h1':
          return para(run(block.text, { bold: true, size: 15, color: '1F3864' }), { spacing: 240 });
        case 'h2':
          return para(run(block.text, { bold: true, size: 12, color: '2E4B7C' }), { spacing: 180 });
        case 'h3':
          return para(run(block.text, { bold: true, size: 10.5 }), { spacing: 140 });
        case 'p':
          return para(runs(block.text, { size: 10 }));
        case 'small':
          return para(runs(block.text, { size: 9, color: '5A6672' }));
        case 'bullet':
          return block.items
            .map((item) => para(runs(`•   ${item}`, { size: 10 }), { indent: 360, spacing: 40 }))
            .join('');
        case 'numbered':
          return block.items
            .map((item, i) => para(runs(`${i + 1}.   ${item}`, { size: 10 }), { indent: 360, spacing: 40 }))
            .join('');
        case 'code':
          return para(run(block.text, { mono: true, size: 8.5 }), { indent: 240, spacing: 60 });
        case 'table':
          return table(block.rows, { widths: block.widths });
        case 'pagebreak':
          return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
        case 'spacer':
          return '<w:p><w:pPr><w:spacing w:after="80"/></w:pPr></w:p>';
        default:
          throw new Error(`docx: no such block type "${block.type}"`);
      }
    })
    .join('');
}

export async function writeDocx(path, list, { title = 'Report', creator = 'SchoolRadar' } = {}) {
  const zip = new JSZip();

  zip.file(
    '[Content_Types].xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
      '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
      '<Default Extension="xml" ContentType="application/xml"/>' +
      '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
      '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
      '<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>' +
      '</Types>',
  );

  zip.file(
    '_rels/.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
      '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>' +
      '</Relationships>',
  );

  zip.file(
    'word/_rels/document.xml.rels',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>',
  );

  zip.file(
    'docProps/core.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" ' +
      'xmlns:dc="http://purl.org/dc/elements/1.1/">' +
      `<dc:title>${esc(title)}</dc:title><dc:creator>${esc(creator)}</dc:creator>` +
      '</cp:coreProperties>',
  );

  zip.file(
    'word/styles.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      '<w:docDefaults><w:rPrDefault><w:rPr>' +
      '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/><w:sz w:val="20"/>' +
      '</w:rPr></w:rPrDefault></w:docDefaults>' +
      '<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/></w:style>' +
      '</w:styles>',
  );

  zip.file(
    'word/document.xml',
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
      '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
      `<w:body>${blocks(list)}` +
      '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/>' +
      '<w:pgMar w:top="1080" w:right="1000" w:bottom="1080" w:left="1000"/></w:sectPr>' +
      '</w:body></w:document>',
  );

  /*
   * `createFolders: false` -- no directory entries in the archive.
   *
   * JSZip adds zero-length entries for `word/`, `_rels/` and so on by default.
   * Word opens the file either way, but a zero-length member that a stricter
   * OOXML reader tries to parse as XML is a needless way to make the report
   * unreadable somewhere else.
   */
  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    createFolders: false,
  });
  writeFileSync(path, buffer);
  return buffer.length;
}
