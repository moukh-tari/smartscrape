import { strFromU8, strToU8, zipSync } from 'fflate';

export interface ExportOptions {
  columns: string[];
  formulaProtection: boolean;
  bom?: boolean;
  numericColumns?: Set<string>;
  imageColumns?: Set<string>;
  images?: Map<string, XlsxImage>;
  formats?: Record<string, CellFormat>;
}

export type CellFormat = 'money' | 'integer' | 'decimal' | 'date' | 'link' | 'email';

const STYLE = { header: 1, money: 2, integer: 3, decimal: 4, date: 5, datetime: 6, link: 7, text: 8 } as const;
const LINK_WIDTH = 40;
const MAX_LINKS = 65000;
const EXCEL_EPOCH = Date.UTC(1899, 11, 30);

export function excelDate(v: string): { serial: number; withTime: boolean } | null {
  const m = v.match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?(Z|[+-]\d{2}:?\d{2})?)?$/);
  if (!m) return null;
  let d: Date;
  if (m[7]) {
    const local = new Date(v);
    if (Number.isNaN(local.getTime())) return null;
    d = new Date(Date.UTC(local.getFullYear(), local.getMonth(), local.getDate(), local.getHours(), local.getMinutes(), local.getSeconds()));
  } else {
    d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)));
    if (d.getUTCMonth() !== +m[2] - 1) return null;
  }
  const serial = (d.getTime() - EXCEL_EPOCH) / 86400000;
  if (serial < 1) return null;
  return { serial: Math.round(serial * 86400) / 86400, withTime: !!m[4] && (d.getUTCHours() + d.getUTCMinutes() + d.getUTCSeconds() > 0) };
}

function linkTarget(v: string, format: CellFormat | undefined): string {
  if (format === 'email' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return `mailto:${v}`;
  return /^https?:\/\/\S+$/i.test(v) && v.length <= 2000 ? v : '';
}

export interface XlsxImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}

export const IMAGE_CELL_PX = 100;

export function collectColumns(rows: Record<string, string>[], preferred: string[] = []): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const c of preferred) if (!seen.has(c)) { seen.add(c); out.push(c); }
  for (const r of rows) for (const k of Object.keys(r)) if (!seen.has(k)) { seen.add(k); out.push(k); }
  return out;
}

export function cleanColumnName(name: string): string {
  const s = name.replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim();
  return s || 'Column';
}

export function uniqueHeaders(columns: string[]): string[] {
  const used = new Map<string, number>();
  return columns.map((c) => {
    const base = cleanColumnName(c);
    const n = used.get(base.toLowerCase()) ?? 0;
    used.set(base.toLowerCase(), n + 1);
    return n ? `${base} (${n + 1})` : base;
  });
}

const NUMERIC = /^-?\d+(\.\d+)?$/;

export function protectFormula(v: string, enabled: boolean): string {
  if (!enabled || !v) return v;
  if (NUMERIC.test(v)) return v;
  return /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
}

function csvCell(v: string, sep: string): string {
  if (v.includes('"') || v.includes(sep) || v.includes('\n') || v.includes('\r')) return `"${v.replace(/"/g, '""')}"`;
  return v;
}

export function toDelimited(rows: Record<string, string>[], opts: ExportOptions, sep = ','): string {
  const headers = uniqueHeaders(opts.columns);
  const lines = [headers.map((h) => csvCell(h, sep)).join(sep)];
  for (const r of rows) {
    lines.push(opts.columns.map((c) => csvCell(protectFormula(r[c] ?? '', opts.formulaProtection), sep)).join(sep));
  }
  return (opts.bom ? '\uFEFF' : '') + lines.join('\r\n');
}

export function toTsv(rows: Record<string, string>[], opts: ExportOptions): string {
  const clean = (v: string) => v.replace(/[\t\r\n]+/g, ' ');
  const headers = uniqueHeaders(opts.columns);
  const lines = [headers.map(clean).join('\t')];
  for (const r of rows) lines.push(opts.columns.map((c) => clean(protectFormula(r[c] ?? '', opts.formulaProtection))).join('\t'));
  return lines.join('\n');
}

export function toJson(rows: Record<string, string>[], opts: ExportOptions): string {
  const headers = uniqueHeaders(opts.columns);
  const out = rows.map((r) => {
    const o: Record<string, string | number> = {};
    opts.columns.forEach((c, i) => {
      const v = r[c] ?? '';
      o[headers[i]] = opts.numericColumns?.has(c) && NUMERIC.test(v) ? Number(v) : v;
    });
    return o;
  });
  return JSON.stringify(out, null, 2);
}

function xmlEscape(s: string): string {
  return s
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function colLetter(i: number): string {
  let s = '';
  let n = i + 1;
  while (n > 0) {
    const m = (n - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

export function toXlsx(rows: Record<string, string>[], opts: ExportOptions, sheetName = 'Data'): Uint8Array {
  const withPictures = !!opts.images && !!opts.imageColumns?.size;
  type Col = { src: string; kind: 'picture' | 'url' | 'plain'; name: string };
  const layout: Col[] = opts.columns.flatMap((c): Col[] =>
    withPictures && opts.imageColumns!.has(c) ? [{ src: c, kind: 'picture', name: c }, { src: c, kind: 'url', name: `${c} URL` }] : [{ src: c, kind: 'plain', name: c }],
  );
  const headers = uniqueHeaders(layout.map((l) => l.name));
  const pictureWidth = Math.ceil(IMAGE_CELL_PX / 7) + 2;
  const widths = headers.map((h, i) => (layout[i].kind === 'picture' ? Math.max(pictureWidth, Math.min(60, h.length + 2)) : Math.min(60, Math.max(10, h.length + 2))));
  const rowXml: string[] = [];
  const placed: { col: number; row: number; key: string }[] = [];
  const links: { ref: string; target: string }[] = [];
  const media = new Map<string, number>();
  const cell = (ref: string, v: string, style: number, numeric: boolean) =>
    numeric
      ? `<c r="${ref}" s="${style}"><v>${v}</v></c>`
      : `<c r="${ref}" t="inlineStr" s="${style}"><is><t xml:space="preserve">${xmlEscape(v.slice(0, 32767))}</t></is></c>`;
  rowXml.push(`<row r="1">${headers.map((h, i) => cell(`${colLetter(i)}1`, h, 1, false)).join('')}</row>`);
  rows.forEach((r, ri) => {
    const rn = ri + 2;
    let rowHasImage = false;
    const cells = layout.map(({ src: c, kind }, ci) => {
      const v = r[c] ?? '';
      if (kind === 'picture' && opts.images!.has(v)) {
        placed.push({ col: ci, row: ri + 1, key: v });
        if (!media.has(v)) media.set(v, media.size + 1);
        rowHasImage = true;
        return '';
      }
      if (v === '') return '';
      const ref = `${colLetter(ci)}${rn}`;
      const fmt = kind === 'plain' ? opts.formats?.[c] : kind === 'url' ? 'link' : undefined;
      if (fmt === 'date') {
        const d = excelDate(v);
        if (d) {
          widths[ci] = Math.max(widths[ci], d.withTime ? 18 : 12);
          return cell(ref, String(d.serial), d.withTime ? STYLE.datetime : STYLE.date, true);
        }
      }
      if (kind !== 'picture' && v.length + 2 > widths[ci]) widths[ci] = Math.min(fmt === 'link' || fmt === 'email' ? LINK_WIDTH : 60, v.length + 2);
      const numeric = kind === 'plain' && (!!opts.numericColumns?.has(c) || fmt === 'money' || fmt === 'integer' || fmt === 'decimal') && NUMERIC.test(v);
      if (numeric) {
        const style = fmt === 'money' ? STYLE.money : fmt === 'integer' && !v.includes('.') ? STYLE.integer : fmt === 'decimal' ? STYLE.decimal : STYLE.text;
        return cell(ref, v, style, true);
      }
      const target = (fmt === 'link' || fmt === 'email') && links.length < MAX_LINKS ? linkTarget(v, fmt) : '';
      if (target) links.push({ ref, target });
      return cell(ref, protectFormula(v, opts.formulaProtection), target ? STYLE.link : STYLE.text, false);
    });
    rowXml.push(`<row r="${rn}"${rowHasImage ? ` ht="${Math.round(IMAGE_CELL_PX * 0.75 + 6)}" customHeight="1"` : ''}>${cells.join('')}</row>`);
  });
  const lastRef = `${colLetter(Math.max(0, headers.length - 1))}${rows.length + 1}`;
  const sheet = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><dimension ref="A1:${lastRef}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${widths
    .map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`)
    .join('')}</cols><sheetData>${rowXml.join('')}</sheetData>${headers.length ? `<autoFilter ref="A1:${lastRef}"/>` : ''}${links.length ? `<hyperlinks>${links.map((l, i) => `<hyperlink ref="${l.ref}" r:id="rIdL${i + 1}"/>`).join('')}</hyperlinks>` : ''}${placed.length ? '<drawing r:id="rId1"/>' : ''}</worksheet>`;
  const safeSheet = xmlEscape(sheetName.replace(/[\\/?*[\]:]/g, ' ').slice(0, 31) || 'Data');
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`),
    '_rels/.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${safeSheet}" sheetId="1" r:id="rId1"/></sheets>${headers.length ? `<definedNames><definedName name="_xlnm._FilterDatabase" localSheetId="0" hidden="1">'${safeSheet.replace(/'/g, "''")}'!$A$1:$${colLetter(headers.length - 1)}$${rows.length + 1}</definedName></definedNames>` : ''}</workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><numFmts count="2"><numFmt numFmtId="164" formatCode="yyyy\-mm\-dd"/><numFmt numFmtId="165" formatCode="yyyy\-mm\-dd\ hh:mm"/></numFmts><fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><u/><sz val="11"/><color rgb="FF0563C1"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFE6F2F3"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" applyAlignment="1"><alignment vertical="center"/></xf></cellStyleXfs><cellXfs count="9"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>${[4, 3, 0, 164, 165].map((id) => `<xf numFmtId="${id}" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="center"/></xf>`).join('')}<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1" applyAlignment="1"><alignment vertical="center"/></xf><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="center"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`),
    'xl/worksheets/sheet1.xml': strToU8(sheet),
  };
  const REL_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const sheetRels = [
    ...(placed.length && opts.images ? [`<Relationship Id="rId1" Type="${REL_NS}/drawing" Target="../drawings/drawing1.xml"/>`] : []),
    ...links.map((l, i) => `<Relationship Id="rIdL${i + 1}" Type="${REL_NS}/hyperlink" Target="${xmlEscape(l.target)}" TargetMode="External"/>`),
  ];
  if (sheetRels.length) files['xl/worksheets/_rels/sheet1.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetRels.join('')}</Relationships>`);
  if (placed.length && opts.images) {
    const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    const anchors = placed
      .map((p, i) => {
        const img = opts.images!.get(p.key)!;
        const cx = Math.round(img.width * 9525);
        const cy = Math.round(img.height * 9525);
        return `<xdr:oneCellAnchor><xdr:from><xdr:col>${p.col}</xdr:col><xdr:colOff>19050</xdr:colOff><xdr:row>${p.row}</xdr:row><xdr:rowOff>19050</xdr:rowOff></xdr:from><xdr:ext cx="${cx}" cy="${cy}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="${i + 2}" name="Picture ${i + 1}"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId${media.get(p.key)}"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill><xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor>`;
      })
      .join('');
    files['xl/drawings/drawing1.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}">${anchors}</xdr:wsDr>`);
    files['xl/drawings/_rels/drawing1.xml.rels'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${Array.from(media.entries())
      .map(([, n]) => `<Relationship Id="rId${n}" Type="${REL}/image" Target="../media/image${n}.jpeg"/>`)
      .join('')}</Relationships>`);
    for (const [key, n] of media) files[`xl/media/image${n}.jpeg`] = opts.images.get(key)!.bytes;
    files['[Content_Types].xml'] = strToU8(
      strFromU8(files['[Content_Types].xml']).replace('<Default Extension="xml"', '<Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="xml"').replace('</Types>', '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>'),
    );
  }
  return zipSync(files, { level: 6 });
}

export function safeFileName(name: string): string {
  return (name.replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-') || 'export').slice(0, 80);
}

const CURRENCY_SUFFIX = ' currency';

export function mergeCurrencyColumns(rows: Record<string, string>[], columns: string[]): { rows: Record<string, string>[]; columns: string[] } {
  const derived = columns.filter((c) => c.endsWith(CURRENCY_SUFFIX) && columns.includes(c.slice(0, -CURRENCY_SUFFIX.length)));
  if (!derived.length) return { rows, columns };
  const used = derived.filter((c) => rows.some((r) => r[c]));
  const plain = columns.find((c) => c.trim().toLowerCase() === 'currency');
  const group = plain ? [plain, ...used] : used;
  const agree = group.length > 0 && rows.every((r) => new Set(group.map((c) => (r[c] ?? '').trim().toUpperCase()).filter(Boolean)).size <= 1);
  if (!agree) return { rows, columns: columns.filter((c) => !derived.includes(c) || used.includes(c)) };
  const target = plain ?? 'Currency';
  const anchor = plain ?? used[0];
  return {
    rows: rows.map((r) => ({ ...r, [target]: group.map((c) => r[c] ?? '').find(Boolean) ?? '' })),
    columns: columns.flatMap((c) => (c === anchor ? [target] : derived.includes(c) ? [] : [c])),
  };
}
