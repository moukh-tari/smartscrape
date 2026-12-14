import { addToSummary, alertText, changeMatches } from '../src/shared/alerts';
import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { applyRegex, canonicalKeyValue, detectCurrency, hashRecord, keyFieldsFor, normalizeValue, parseNumber, parseNumbers, processRecord, recordKey, sanitizeText, SOURCE_KEY, toIsoDate, absolutizeUrl } from '../src/shared/validate';
import { collectColumns, protectFormula, toDelimited, toJson, toTsv, toXlsx, excelDate, mergeCurrencyColumns, uniqueHeaders, safeFileName } from '../src/shared/export';
import { isAllowed, parseRobots } from '../src/shared/robots';
import { filterUrls, parseSitemap, resolveSitemap } from '../src/shared/sitemap';
import { newField, normalizeConfig } from '../src/shared/defaults';
import { configUrls, originPatterns } from '../src/shared/messages';
import { robotsTxt, sitemapXml } from '../test-site/pages.mjs';
import { addFieldStats, coverageNotes } from '../src/shared/quality';
import { lastChange, moveColumn, orderColumns } from '../src/ui/columns';
import type { FieldDef } from '../src/shared/types';

describe('column order', () => {
  it('applies a saved order, drops stale names and appends new columns', () => {
    expect(orderColumns(['A', 'B', 'C', 'D'], ['C', 'Gone', 'A', 'C'])).toEqual(['C', 'A', 'B', 'D']);
    expect(orderColumns(['A', 'B'], [])).toEqual(['A', 'B']);
  });

  it('moves a column and ignores out-of-range moves', () => {
    expect(moveColumn(['A', 'B', 'C', 'D'], 0, 2)).toEqual(['B', 'C', 'A', 'D']);
    expect(moveColumn(['A', 'B', 'C', 'D'], 3, 0)).toEqual(['D', 'A', 'B', 'C']);
    const same = ['A', 'B'];
    expect(moveColumn(same, 0, 5)).toBe(same);
    expect(moveColumn(same, 1, 1)).toBe(same);
  });
});

describe('validate', () => {
  it('sanitizes control characters and whitespace', () => {
    expect(sanitizeText('  a\u0000b \n\t c\u200B ')).toBe('ab c');
    expect(sanitizeText(null)).toBe('');
  });

  it('parses numbers in different locales', () => {
    expect(parseNumber('$1,299.99')).toBe(1299.99);
    expect(parseNumber('1.299,99 €')).toBe(1299.99);
    expect(parseNumber('12,5')).toBe(12.5);
    expect(parseNumber('1,000')).toBe(1000);
    expect(parseNumber('1.000.000')).toBe(1000000);
    expect(parseNumber('n/a')).toBeNull();
  });

  it('reads only the first number when the text holds several', () => {
    expect(parseNumber('$10 - $20')).toBe(10);
    expect(parseNumber('$10-$20')).toBe(10);
    expect(parseNumber('Was $1,299.99 Now $999.99')).toBe(1299.99);
    expect(parseNumber('Rating 4.5 / 5')).toBe(4.5);
    expect(parseNumber('1 234,50 €')).toBe(1234.5);
    expect(parseNumber('-12.5')).toBe(-12.5);
    expect(normalizeValue('price', '$10 - $20', '', 'Price')).toEqual({ value: '10', valid: true, extra: { 'Price currency': 'USD' } });
  });

  it('detects currencies', () => {
    expect(detectCurrency('$12')).toBe('USD');
    expect(detectCurrency('12,00 €')).toBe('EUR');
    expect(detectCurrency('150 DH')).toBe('MAD');
    expect(detectCurrency('GBP 4')).toBe('GBP');
    expect(detectCurrency('42')).toBe('');
  });

  it('normalizes typed values', () => {
    expect(normalizeValue('email', 'mailto:Hello@Example.com?subject=x', '', 'Email')).toEqual({ value: 'hello@example.com', valid: true });
    expect(normalizeValue('email', 'not-an-email', '', 'Email').valid).toBe(false);
    expect(normalizeValue('phone', 'tel:+1 555 123 4567', '', 'Phone')).toEqual({ value: '+1 555 123 4567', valid: true });
    expect(normalizeValue('phone', '12', '', 'Phone').valid).toBe(false);
    expect(normalizeValue('url', '/a?b=1', 'https://x.test/list', 'Link').value).toBe('https://x.test/a?b=1');
    expect(normalizeValue('url', 'javascript:alert(1)', 'https://x.test/', 'Link').valid).toBe(false);
    expect(normalizeValue('price', '€ 1.234,50', '', 'Price')).toEqual({ value: '1234.5', valid: true, extra: { 'Price currency': 'EUR' } });
    expect(normalizeValue('date', '05/03/2024', '', 'Date').value).toBe('2024-03-05');
  });

  it('rejects dangerous URL schemes', () => {
    expect(absolutizeUrl('javascript:void(0)', 'https://a.test')).toBe('');
    expect(absolutizeUrl('data:text/html,<b>', 'https://a.test')).toBe('');
  });

  it('converts dates to ISO', () => {
    expect(toIsoDate('2024-03-01')).toBe('2024-03-01');
    expect(toIsoDate('garbage')).toBe('');
  });

  it('keeps the calendar day for date-only values in any time zone', () => {
    expect(toIsoDate('March 5, 2024')).toBe('2024-03-05');
    expect(toIsoDate('Dec 31, 2023')).toBe('2023-12-31');
    expect(toIsoDate('05/03/2024')).toBe('2024-03-05');
  });

  it('applies regex with capture groups and multiple matches', () => {
    expect(applyRegex('SKU SS-0042 and SS-0043', 'SS-(\\d+)', false)).toBe('0042');
    expect(applyRegex('SKU SS-0042 and SS-0043', 'SS-(\\d+)', true)).toBe('0042; 0043');
    expect(applyRegex('abc', '([', false)).toBe('abc');
  });

  it('processes records with required fields, defaults and invalid values', () => {
    const fields = [
      newField({ name: 'Name', required: true }),
      newField({ name: 'Price', type: 'price' }),
      newField({ name: 'Email', type: 'email', defaultValue: '' }),
      newField({ name: 'Country', defaultValue: 'MA' }),
      newField({ name: 'Disabled', enabled: false }),
    ];
    const ok = processRecord({ Name: ' Lamp ', Price: '$10.50', Email: 'bad', Country: '' }, fields, '');
    expect(ok.dropReason).toBeUndefined();
    expect(ok.data).toEqual({ Name: 'Lamp', Price: '10.5', 'Price currency': 'USD', Email: 'bad', Country: 'MA' });
    expect(ok.invalidFields).toEqual(['Email']);
    expect(processRecord({ Name: '', Price: '$1' }, fields, '').dropReason).toMatch(/required/);
    expect(processRecord({}, [newField({ name: 'A' })], '').dropReason).toBe('empty record');
  });

  it('hashes records case- and whitespace-insensitively, honoring key fields', async () => {
    const a = await hashRecord({ Name: 'Lamp', Price: '10' }, []);
    const b = await hashRecord({ Price: '10', Name: '  lamp ' }, []);
    const c = await hashRecord({ Name: 'Lamp', Price: '11' }, []);
    const d = await hashRecord({ Name: 'Lamp', Price: '11' }, ['Name']);
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(d).toBe(await hashRecord({ Name: 'lamp', Price: '99' }, ['Name']));
  });
});

describe('export', () => {
  const rows: Record<string, string>[] = [
    { Name: 'Lamp, "Deluxe"', Price: '10.5', Formula: '=SUM(A1)' },
    { Name: 'Kettle\nSteel', Price: '-3', Extra: 'x' },
  ];
  const columns = collectColumns(rows, ['Price']);

  it('collects columns in a stable order', () => {
    expect(columns).toEqual(['Price', 'Name', 'Formula', 'Extra']);
  });

  it('makes headers unique and clean', () => {
    expect(uniqueHeaders(['Name', 'name', ' Price\n', ''])).toEqual(['Name', 'name (2)', 'Price', 'Column']);
  });

  it('protects against formula injection but keeps numbers', () => {
    expect(protectFormula('=1+1', true)).toBe("'=1+1");
    expect(protectFormula('-3', true)).toBe('-3');
    expect(protectFormula('@cmd', false)).toBe('@cmd');
  });

  it('writes RFC 4180 CSV with BOM', () => {
    const csv = toDelimited(rows, { columns, formulaProtection: true, bom: true });
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const lines = csv.slice(1).split('\r\n');
    expect(lines[0]).toBe('Price,Name,Formula,Extra');
    expect(lines[1]).toBe(`10.5,"Lamp, ""Deluxe""",'=SUM(A1),`);
    expect(csv).toContain('"Kettle\nSteel"');
  });

  it('writes TSV for spreadsheets without breaking rows', () => {
    const tsv = toTsv(rows, { columns, formulaProtection: true });
    expect(tsv.split('\n')).toHaveLength(3);
    expect(tsv).toContain('Kettle Steel');
  });

  it('writes JSON with numeric columns', () => {
    const parsed = JSON.parse(toJson(rows, { columns, formulaProtection: true, numericColumns: new Set(['Price']) }));
    expect(parsed[0].Price).toBe(10.5);
    expect(parsed[1].Price).toBe(-3);
    expect(parsed[0].Formula).toBe('=SUM(A1)');
  });

  it('writes a valid XLSX package', () => {
    const bytes = toXlsx(rows, { columns, formulaProtection: true, numericColumns: new Set(['Price']) }, 'My: Sheet');
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual(['[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/sheet1.xml']);
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('<c r="A2" s="8"><v>10.5</v></c>');
    expect(sheet).toContain('Lamp, &quot;Deluxe&quot;');
    expect(sheet).toContain("'=SUM(A1)");
    expect(sheet).toContain('<autoFilter ref="A1:D3"/>');
    expect(strFromU8(files['xl/workbook.xml'])).toContain('name="My  Sheet"');
    const parser = new DOMParser();
    for (const name of Object.keys(files)) {
      const doc = parser.parseFromString(strFromU8(files[name]), 'application/xml');
      expect(doc.getElementsByTagName('parsererror').length, name).toBe(0);
    }
  });

  it('embeds pictures with drawing, relationships and media parts', () => {
    const jpg = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
    const imgRows = [{ Name: 'A', Image: 'https://x.test/a.jpg' }, { Name: 'B', Image: 'https://x.test/a.jpg' }, { Name: 'C', Image: 'https://x.test/missing.jpg' }, { Name: 'D', Image: '' }];
    const bytes = toXlsx(imgRows, { columns: ['Name', 'Image'], formulaProtection: true, imageColumns: new Set(['Image']), images: new Map([['https://x.test/a.jpg', { bytes: jpg, width: 80, height: 100 }]]) });
    const files = unzipSync(bytes);
    expect(Object.keys(files).sort()).toEqual([
      '[Content_Types].xml', '_rels/.rels', 'xl/_rels/workbook.xml.rels', 'xl/drawings/_rels/drawing1.xml.rels', 'xl/drawings/drawing1.xml', 'xl/media/image1.jpeg', 'xl/styles.xml', 'xl/workbook.xml', 'xl/worksheets/_rels/sheet1.xml.rels', 'xl/worksheets/sheet1.xml',
    ]);
    const sheet = strFromU8(files['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('<drawing r:id="rId1"/>');
    expect(sheet).toContain('<row r="2" ht="81" customHeight="1">');
    expect(sheet).not.toContain('<row r="4" ht=');
    expect(sheet).toContain('<t xml:space="preserve">Image URL</t>');
    expect(sheet).not.toMatch(/<c r="B2"/);
    expect(sheet).toContain('<c r="C2" t="inlineStr" s="7"><is><t xml:space="preserve">https://x.test/a.jpg</t>');
    expect(sheet).toContain('<c r="B4" t="inlineStr" s="8"><is><t xml:space="preserve">https://x.test/missing.jpg</t>');
    expect(sheet).toContain('<col min="2" max="2" width="17" customWidth="1"/>');
    expect(strFromU8(files['xl/styles.xml'])).toContain('<alignment vertical="center"/>');
    const drawing = strFromU8(files['xl/drawings/drawing1.xml']);
    expect(drawing.match(/<xdr:oneCellAnchor>/g)).toHaveLength(2);
    expect(drawing).toContain('<xdr:row>1</xdr:row>');
    expect(drawing).toContain('<xdr:row>2</xdr:row>');
    expect(drawing).toContain('cx="' + 80 * 9525 + '"');
    expect(strFromU8(files['xl/drawings/_rels/drawing1.xml.rels'])).toContain('Target="../media/image1.jpeg"');
    expect(strFromU8(files['[Content_Types].xml'])).toContain('Extension="jpeg"');
    expect(Array.from(files['xl/media/image1.jpeg'])).toEqual(Array.from(jpg));
    const parser = new DOMParser();
    for (const name of Object.keys(files).filter((n) => /\.(xml|rels)$/.test(n))) {
      expect(parser.parseFromString(strFromU8(files[name]), 'application/xml').getElementsByTagName('parsererror').length, name).toBe(0);
    }
  });

  it('builds safe file names', () => {
    expect(safeFileName('My/Project: <1>')).toBe('MyProject-1');
    expect(safeFileName('???')).toBe('export');
  });
});

describe('robots.txt', () => {
  const rules = parseRobots(`User-agent: Googlebot\nDisallow: /\n\nUser-agent: *\nDisallow: /private/\nAllow: /private/public$\nDisallow: /*.pdf$\nCrawl-delay: 2\n`);

  it('picks the wildcard group and crawl delay', () => {
    expect(rules.crawlDelay).toBe(2);
    expect(rules.disallow).toEqual(['/private/', '/*.pdf$']);
  });

  it('evaluates longest-match allow/disallow', () => {
    expect(isAllowed(rules, 'https://a.test/products')).toBe(true);
    expect(isAllowed(rules, 'https://a.test/private/x')).toBe(false);
    expect(isAllowed(rules, 'https://a.test/private/public')).toBe(true);
    expect(isAllowed(rules, 'https://a.test/file.pdf')).toBe(false);
    expect(isAllowed(rules, 'https://a.test/file.pdf?x=1')).toBe(true);
  });

  it('prefers a group targeting SmartScrape', () => {
    const r = parseRobots('User-agent: *\nDisallow: /\n\nUser-agent: SmartScrape\nDisallow: /admin\n');
    expect(isAllowed(r, 'https://a.test/page')).toBe(true);
    expect(isAllowed(r, 'https://a.test/admin/x')).toBe(false);
  });

  it('matches the test site robots.txt', () => {
    const r = parseRobots(robotsTxt());
    expect(isAllowed(r, 'http://localhost:8787/private/secret')).toBe(false);
    expect(isAllowed(r, 'http://localhost:8787/products')).toBe(true);
    expect(r.crawlDelay).toBe(1);
  });
});

describe('sitemap', () => {
  it('parses url sets and filters', () => {
    const parsed = parseSitemap(sitemapXml('http://localhost:8787'));
    expect(parsed.isIndex).toBe(false);
    expect(parsed.locs).toHaveLength(21);
    expect(filterUrls(parsed.locs, '/product/')).toHaveLength(20);
    expect(filterUrls(parsed.locs, '/product\\/1\\d$/')).toHaveLength(10);
  });

  it('follows sitemap indexes and respects the limit', async () => {
    const files: Record<string, string> = {
      'https://s.test/index.xml': '<sitemapindex><sitemap><loc>https://s.test/a.xml</loc></sitemap><sitemap><loc>https://s.test/b.xml</loc></sitemap></sitemapindex>',
      'https://s.test/a.xml': '<urlset><url><loc>https://s.test/1</loc></url><url><loc>https://s.test/2?a=1&amp;b=2</loc></url></urlset>',
      'https://s.test/b.xml': '<urlset><url><loc>https://s.test/3</loc></url></urlset>',
    };
    const fetcher = async (u: string) => files[u];
    expect(await resolveSitemap('https://s.test/index.xml', '', 10, fetcher)).toEqual(['https://s.test/1', 'https://s.test/2?a=1&b=2', 'https://s.test/3']);
    expect(await resolveSitemap('https://s.test/index.xml', '', 2, fetcher)).toHaveLength(2);
  });

  it('accepts plain-text URL lists', () => {
    expect(parseSitemap('https://a.test/1\nnot a url\nhttps://a.test/2').locs).toEqual(['https://a.test/1', 'https://a.test/2']);
  });
});

describe('config helpers', () => {
  it('normalizes partial configs', () => {
    const cfg = normalizeConfig({ startUrl: 'https://a.test', limits: { maxPages: 3 } as never, fields: [{ name: 'X' } as never] });
    expect(cfg.limits.maxPages).toBe(3);
    expect(cfg.limits.retries).toBe(2);
    expect(cfg.fields[0].id).toMatch(/^f_/);
    expect(cfg.fields[0].enabled).toBe(true);
  });

  it('computes permission origins only for http(s)', () => {
    expect(originPatterns(['https://www.shop.test/a', 'chrome://x', 'bad'])).toEqual(['*://shop.test/*', '*://*.shop.test/*']);
    const cfg = normalizeConfig({ sourceMode: 'list', urls: ['https://a.test/1'] });
    expect(configUrls(cfg)).toEqual(['https://a.test/1']);
  });
});

describe('record identity for re-runs', () => {
  const f = (name: string, type: FieldDef['type'], source: FieldDef['source'] = 'text') => newField({ name, type, source });

  it('picks a link column, then a title, then the page URL', () => {
    const base = { dedupe: { enabled: true, keyFields: [] as string[], mode: 'update' as const }, itemSelector: '.card' };
    expect(keyFieldsFor({ ...base, fields: [f('Title', 'text'), f('Title URL', 'url', 'href'), f('Price', 'price')] })).toEqual(['Title URL']);
    expect(keyFieldsFor({ ...base, fields: [f('Price', 'price'), f('Name', 'text')] })).toEqual(['Name']);
    expect(keyFieldsFor({ ...base, itemSelector: '', fields: [f('Heading', 'text')] })).toEqual([SOURCE_KEY]);
    expect(keyFieldsFor({ ...base, dedupe: { ...base.dedupe, keyFields: ['Price', 'Gone'] }, fields: [f('Price', 'price')] })).toEqual(['Price']);
    expect(keyFieldsFor({ ...base, dedupe: { ...base.dedupe, mode: 'skip' }, fields: [f('Title URL', 'url', 'href')] })).toEqual([]);
  });

  it('ignores tracking parameters, fragments and www in URL keys', async () => {
    expect(canonicalKeyValue('https://www.shop.test/p/1/?utm_source=a&id=3#x')).toBe('https://shop.test/p/1/?id=3');
    expect(await recordKey({ L: 'https://shop.test/p/1?gclid=z' }, ['L'], '')).toBe(await recordKey({ L: 'https://www.shop.test/p/1' }, ['L'], ''));
    expect(await recordKey({ A: '1' }, [SOURCE_KEY], 'https://a.test/x')).not.toBe(await recordKey({ A: '1' }, [SOURCE_KEY], 'https://a.test/y'));
  });

  it('describes the latest change of a record', () => {
    expect(lastChange({ changes: [{ at: 1, field: 'Price', from: '9', to: '8' }, { at: 2, field: 'Price', from: '8', to: '7' }, { at: 2, field: 'Stock', from: 'In', to: '' }] })).toBe('Price: 8 → 7; Stock: In → (empty)');
    expect(lastChange({})).toBe('');
  });
});

describe('field coverage checks', () => {
  it('counts filled values across batches and flags partly or never filled fields', () => {
    let s = addFieldStats({}, [{ Price: '10', Title: 'A', Discount: '' }, { Price: '', Title: 'B', Discount: '' }], ['Price', 'Title', 'Discount', 'Brand']);
    s = addFieldStats(s, [{ Price: '12', Title: 'C', Discount: '-2' }, { Price: '13', Title: 'D', Discount: '' }], ['Price', 'Title', 'Discount', 'Brand']);
    expect(s.Price).toEqual({ filled: 3, total: 4 });
    const notes = coverageNotes(s);
    expect(notes.map((n) => [n.field, n.level])).toEqual([['Brand', 'warn'], ['Price', 'warn'], ['Discount', 'info']]);
    expect(notes.find((n) => n.field === 'Price')!.message).toBe('"Price" is empty on 1 of 4 rows. Some items may use a different layout; check those rows in Results.');
    expect(notes.some((n) => n.field === 'Title')).toBe(false);
    expect(coverageNotes({ X: { filled: 0, total: 2 } })).toEqual([]);
  });
});

describe('picking one number from text with several', () => {
  it('keeps the first, last, lowest or highest number', () => {
    const t = 'Was $1,299.99 Now $999.99';
    expect(parseNumbers(t)).toEqual([1299.99, 999.99]);
    expect(parseNumber(t, 'last')).toBe(999.99);
    expect(parseNumber(t, 'min')).toBe(999.99);
    expect(parseNumber('$10 - $20', 'max')).toBe(20);
    expect(parseNumbers('10-20')).toEqual([10, 20]);
    expect(parseNumbers('-5 to 3')).toEqual([-5, 3]);
    expect(parseNumbers('36 119,00 MAD 36 999,00 MAD')).toEqual([36119, 36999]);
  });

  it('applies the pick option in records', () => {
    const fields = [newField({ name: 'Price', selector: '', type: 'price', pick: 'last' }), newField({ name: 'Size', selector: '', type: 'number', pick: 'max' })];
    const r = processRecord({ Price: 'Was €20,00 now €15,50', Size: '10 - 40 cm' }, fields, '');
    expect(r.data).toMatchObject({ Price: '15.5', 'Price currency': 'EUR', Size: '40' });
  });
});

describe('alerts', () => {
  const base = { enabled: true, onNew: true, onChange: true, field: '', direction: 'any' as const };
  const drop = [{ at: 1, field: 'Price', from: '199.00', to: '149.00' }];
  const rise = [{ at: 1, field: 'Price', from: '149', to: '199' }];
  const stock = [{ at: 1, field: 'Stock', from: 'In stock', to: 'Sold out' }];

  it('matches changes by field and direction', () => {
    expect(changeMatches(base, stock)).toBe(true);
    expect(changeMatches({ ...base, field: 'Price' }, stock)).toBe(false);
    expect(changeMatches({ ...base, field: 'Price', direction: 'down' }, drop)).toBe(true);
    expect(changeMatches({ ...base, field: 'Price', direction: 'down' }, rise)).toBe(false);
    expect(changeMatches({ ...base, field: 'Price', direction: 'up' }, rise)).toBe(true);
    expect(changeMatches({ ...base, field: 'Price', direction: 'down' }, [{ at: 1, field: 'Price', from: '', to: '10' }])).toBe(false);
  });

  it('builds a run summary and notification text', () => {
    const alerts = { ...base, field: 'Price', direction: 'down' as const };
    let s = addToSummary(undefined, alerts, 2, [{ data: { Title: 'Desk' }, changes: drop }, { data: { Title: 'Lamp' }, changes: rise }], (d) => d.Title);
    s = addToSummary(s, alerts, 1, [], (d) => d.Title);
    expect(s).toEqual({ added: 3, changed: 2, matched: 1, examples: ['Desk: Price 199.00 → 149.00'] });
    expect(alertText('Shop', alerts, s)).toEqual({ title: 'Shop: 1 Price dropped, 3 new', message: 'Desk: Price 199.00 → 149.00' });
    expect(alertText('Shop', { ...alerts, onNew: false }, { ...s, matched: 0 })).toBeNull();
  });
});

describe('xlsx formats', () => {
  const read = (bytes: Uint8Array) => {
    const z = unzipSync(bytes);
    return { sheet: strFromU8(z['xl/worksheets/sheet1.xml']), rels: z['xl/worksheets/_rels/sheet1.xml.rels'] ? strFromU8(z['xl/worksheets/_rels/sheet1.xml.rels']) : '', styles: strFromU8(z['xl/styles.xml']) };
  };

  it('converts ISO dates to Excel serial dates', () => {
    expect(excelDate('2024-03-07')).toEqual({ serial: 45358, withTime: false });
    expect(excelDate('2024-03-07T12:00:00')).toEqual({ serial: 45358.5, withTime: true });
    expect(excelDate('2024-02-31')).toBeNull();
    expect(excelDate('07/03/2024')).toBeNull();
  });

  it('writes money, dates and clickable links', () => {
    const rows = [
      { Title: 'Desk', Price: '1299.5', Date: '2024-03-07', Link: 'https://shop.test/desk?a=1&b=2', Email: 'a@b.co', Note: 'https://not-a-link-col.test' },
      { Title: 'Lamp', Price: 'n/a', Date: 'soon', Link: 'javascript:alert(1)', Email: 'nope', Note: '' },
    ];
    const { sheet, rels, styles } = read(toXlsx(rows, { columns: ['Title', 'Price', 'Date', 'Link', 'Email', 'Note'], formulaProtection: true, formats: { Price: 'money', Date: 'date', Link: 'link', Email: 'email' } }));
    expect(sheet).toContain('<c r="B2" s="2"><v>1299.5</v></c>');
    expect(sheet).toContain('<c r="C2" s="5"><v>45358</v></c>');
    expect(sheet).toContain('<c r="B3" t="inlineStr" s="8">');
    expect(sheet).toContain('<hyperlinks><hyperlink ref="D2" r:id="rIdL1"/><hyperlink ref="E2" r:id="rIdL2"/></hyperlinks>');
    expect(sheet).toContain('<c r="D2" t="inlineStr" s="7">');
    expect(rels).toContain('Target="https://shop.test/desk?a=1&amp;b=2" TargetMode="External"');
    expect(rels).toContain('Target="mailto:a@b.co"');
    expect(rels).not.toContain('javascript');
    expect(styles).toContain('<cellXfs count="9">');
    expect((styles.match(/<xf numFmtId/g) ?? []).length).toBe(10);
  });

  it('keeps the drawing relationship next to links when pictures are embedded', () => {
    const images = new Map([['https://x.test/a.jpg', { bytes: new Uint8Array([1, 2]), width: 50, height: 40 }]]);
    const { sheet, rels } = read(toXlsx([{ Img: 'https://x.test/a.jpg' }], { columns: ['Img'], formulaProtection: true, imageColumns: new Set(['Img']), images }));
    expect(rels).toContain('Id="rId1"');
    expect(rels).toContain('Id="rIdL1"');
    expect(sheet).toContain('<hyperlink ref="B2" r:id="rIdL1"/>');
    expect(sheet.indexOf('<hyperlinks>')).toBeLessThan(sheet.indexOf('<drawing'));
  });
});

describe('currency columns', () => {
  it('folds identical per-price currency columns into one', () => {
    const rows = [
      { Price: '10', 'Price currency': 'MAD', Old: '12', 'Old currency': 'MAD', Fee: '1', 'Fee currency': '' },
      { Price: '20', 'Price currency': 'MAD', Old: '', 'Old currency': '', Fee: '2', 'Fee currency': '' },
    ];
    const out = mergeCurrencyColumns(rows, ['Price', 'Price currency', 'Old', 'Old currency', 'Fee', 'Fee currency']);
    expect(out.columns).toEqual(['Price', 'Currency', 'Old', 'Fee']);
    expect(out.rows.map((r) => r.Currency)).toEqual(['MAD', 'MAD']);
  });

  it('reuses an existing Currency column and keeps differing currencies apart', () => {
    const same = mergeCurrencyColumns([{ Title: 'A', Price: '1', 'Price currency': 'EUR', Currency: 'eur' }], ['Title', 'Price', 'Price currency', 'Currency']);
    expect(same.columns).toEqual(['Title', 'Price', 'Currency']);
    const mixed = mergeCurrencyColumns([{ A: '1', 'A currency': 'EUR', B: '2', 'B currency': 'USD' }], ['A', 'A currency', 'B', 'B currency']);
    expect(mixed.columns).toEqual(['A', 'A currency', 'B', 'B currency']);
    expect(mergeCurrencyColumns([{ X: '1' }], ['X']).columns).toEqual(['X']);
  });

  it('centers plain text cells with their own style', () => {
    const z = unzipSync(toXlsx([{ T: 'hello', U: 'https://a.test/' + 'x'.repeat(100) }], { columns: ['T', 'U'], formulaProtection: true, formats: { U: 'link' } }));
    const sheet = strFromU8(z['xl/worksheets/sheet1.xml']);
    expect(sheet).toContain('<c r="A2" t="inlineStr" s="8">');
    expect(sheet).toContain('<col min="2" max="2" width="40"');
    expect(strFromU8(z['xl/styles.xml'])).toContain('<cellXfs count="9">');
  });
});

describe('xlsx styles', () => {
  it('declares the Normal cell style so Excel keeps text centered', () => {
    const styles = strFromU8(unzipSync(toXlsx([{ A: 'x' }], { columns: ['A'], formulaProtection: true }))['xl/styles.xml']);
    expect(styles).toContain('<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>');
    expect(styles.indexOf('<cellStyles')).toBeGreaterThan(styles.indexOf('</cellXfs>'));
  });
});
