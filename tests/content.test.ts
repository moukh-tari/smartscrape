import { describe, expect, it } from 'vitest';
import { analyzePage } from '../src/content/analyzer';
import { extractItems } from '../src/content/extractor';
import { detectPagination, findNext } from '../src/content/pagination';
import { loosenSelector, readJsonLd, readSpec, relativeSelector, uniqueSelector } from '../src/content/dom';
import { analyzeDetail, fetchDetails } from '../src/content/detail';
import { pendingContent } from '../src/content/waiter';
import { processRecord } from '../src/shared/validate';
import { newField } from '../src/shared/defaults';
import { contactPage, product, productDetail, productsPage, tablePage, company, PER_PAGE, layout, productCard } from '../test-site/pages.mjs';

function load(html: string): Document {
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.replaceChild(document.adoptNode(parsed.documentElement), document.documentElement);
  return document;
}

function processed(doc: Document, itemSelector: string, fields: ReturnType<typeof newField>[]) {
  return extractItems(doc, itemSelector, fields)
    .records.map((r) => processRecord(r, fields, doc.location.href))
    .filter((r) => !r.dropReason)
    .map((r) => r.data);
}

describe('analyzer on a paginated product listing', () => {
  it('finds the product cards with title, link, image and price', () => {
    const doc = load(productsPage(1));
    const result = analyzePage(doc);
    const top = result.candidates[0];
    expect(top.kind).toBe('list');
    expect(top.count).toBe(PER_PAGE);
    expect(top.label).toMatch(/Product listing/);
    expect(top.itemSelector).toBe('article.product-card');
    const types = top.fields.map((f) => f.type);
    expect(types).toContain('price');
    expect(types).toContain('image');
    expect(types).toContain('url');
    const rows = processed(doc, top.itemSelector, top.fields);
    expect(rows).toHaveLength(PER_PAGE);
    const titleField = top.fields.find((f) => f.name === 'Title')!;
    const priceField = top.fields.find((f) => f.type === 'price')!;
    expect(rows[0][titleField.name]).toBe(product(1).name);
    expect(rows[0][priceField.name]).toBe(String(Number(product(1).price)));
    expect(rows[0][`${priceField.name} currency`]).toBe('USD');
    const linkField = top.fields.find((f) => f.type === 'url')!;
    expect(rows[0][linkField.name]).toBe(new URL('/product/1', doc.location.href).href);
  });

  it('detects rel=next pagination and the disabled last page', () => {
    const first = load(productsPage(1));
    const det = detectPagination(first);
    expect(det.mode).toBe('next');
    expect(det.nextSelector).toBe('a[rel~="next"]');
    const info = findNext(first, det.nextSelector, 'next');
    expect(info.found).toBe(true);
    expect(info.href).toMatch(/\/products\?page=2$/);
    const last = load(productsPage(5));
    const lastInfo = findNext(last, det.nextSelector, 'next');
    expect(lastInfo.found && !lastInfo.disabled).toBe(false);
  });
});

describe('analyzer on a table', () => {
  it('maps headers to typed fields and extracts every row', () => {
    const doc = load(tablePage());
    const result = analyzePage(doc);
    const table = result.candidates.find((c) => c.kind === 'table')!;
    expect(table).toBeDefined();
    expect(table.count).toBe(24);
    const byName = Object.fromEntries(table.fields.map((f) => [f.name, f]));
    expect(byName.Email.type).toBe('email');
    expect(byName.Phone.type).toBe('phone');
    expect(byName['Website link'].type).toBe('url');
    const rows = processed(doc, table.itemSelector, table.fields);
    expect(rows).toHaveLength(24);
    expect(rows[3].Company).toBe(company(3).name);
    expect(rows[3].Email).toBe(company(3).email);
    expect(rows[3].Phone).toBe(company(3).phone);
    expect(rows[3]['Website link']).toBe(company(3).website + '/');
  });
});

describe('page-level extraction', () => {
  it('extracts emails, phones and address from a contact page', () => {
    const doc = load(contactPage());
    const page = analyzePage(doc).candidates.find((c) => c.kind === 'page')!;
    const rows = processed(doc, '', page.fields);
    expect(rows).toHaveLength(1);
    expect(rows[0].Emails).toBe('hello@smartscrape-test.example; sales@smartscrape-test.example');
    expect(rows[0].Phones).toBe('+15551234567');
    expect(rows[0].Address).toContain('San Francisco');
    expect(rows[0].Heading).toBe('Contact Us');
  });
});

describe('load more and custom fields', () => {
  it('detects a load-more button', () => {
    const doc = load(layout('x', `<div class="grid">${[1, 2, 3, 4].map((i) => productCard(product(i))).join('')}</div><button class="more">Load more</button>`));
    const det = detectPagination(doc);
    expect(det.mode).toBe('loadMore');
    expect(findNext(doc, det.nextSelector, 'loadMore').found).toBe(true);
  });

  it('applies custom selectors, attributes and regex rules', () => {
    const doc = load(layout('x', `<ul id="people"><li data-id="7"><b>Ann</b> <span>ann@x.test</span> SKU: A-1</li><li data-id="8"><b>Bob</b> <span>bob@x.test</span> SKU: B-2</li></ul>`));
    const fields = [
      newField({ name: 'Name', selector: ':scope > b', required: true }),
      newField({ name: 'Id', selector: '', source: 'attr', attr: 'data-id', type: 'number' }),
      newField({ name: 'SKU', selector: '', regex: 'SKU: ([A-Z]-\\d)' }),
      newField({ name: 'Email', selector: 'span', type: 'email', transform: 'uppercase' }),
    ];
    const rows = processed(doc, '#people > li', fields);
    expect(rows).toEqual([
      { Name: 'Ann', Id: '7', SKU: 'A-1', Email: 'ann@x.test' },
      { Name: 'Bob', Id: '8', SKU: 'B-2', Email: 'bob@x.test' },
    ]);
  });

  it('builds selectors that resolve back to the same element', () => {
    const doc = load(productsPage(2));
    const card = doc.querySelectorAll('article.product-card')[4];
    const price = card.querySelector('.price')!;
    expect(doc.querySelector(uniqueSelector(price))).toBe(price);
    expect(card.querySelector(relativeSelector(card, price))).toBe(price);
  });
});

describe('bot-protection detection', () => {
  it('flags a Cloudflare challenge page and ignores normal pages', async () => {
    const { detectChallenge } = await import('../src/content/waiter');
    const doc = load('<!doctype html><html><head><title>Just a moment...</title></head><body><div id="challenge-form"></div></body></html>');
    expect(detectChallenge(doc)).toBe('Just a moment...');
    expect(detectChallenge(load(productsPage(1)))).toBe('');
  });
});

describe('field selectors tolerate per-item class variants', () => {
  const card = (i: number, discounted: boolean) => `<article class="product-miniature"><div class="product-block"><div class="product-left-block"><ul class="product-flags">${discounted ? `<li class="product-flag discount">-${i}80,00 MAD</li>` : ''}<li class="product-flag pack">Pack</li></ul><h3 class="product-title"><a href="/p/${i}">Setup ${i}</a></h3></div><div class="product-right-block"><div class="product-price-and-shipping${discounted ? ' new-price' : ''}"><span class="price">${10 + i} 119,00\u00A0MAD</span>${discounted ? `<span class="regular-price">${10 + i} 999,00\u00A0MAD</span>` : ''}<div class="upccr-lb"><strong>${i},50\u00A0MAD</strong></div></div></div></div></article>`;
  const N = 30;
  const page = () => layout('Setups', `<div class="products">${Array.from({ length: N }, (_, i) => card(i + 1, i + 1 !== 28 && i + 1 !== 30)).join('')}</div>`);

  it('the analyzer gives every card a price, even variants outside the sampled items', () => {
    const doc = load(page());
    const top = analyzePage(doc).candidates[0];
    const price = top.fields.find((f) => f.name === 'Price')!;
    expect(price.selector).toContain('span.price');
    expect(price.selector).not.toContain('new-price');
    expect(top.fields.map((f) => f.name)).toEqual(expect.arrayContaining(['Discount', 'Original price']));
    const rows = processed(doc, top.itemSelector, top.fields);
    expect(rows).toHaveLength(N);
    expect(rows.map((r) => r.Price)).toEqual(Array.from({ length: N }, (_, i) => String((11 + i) * 1000 + 119)));
    expect(rows[0].Discount).toBe('-180');
    expect([rows[27].Discount, rows[29].Discount]).toEqual(['', '']);
  });

  it('loosening never moves an item to a different element', () => {
    const doc = load(page());
    const items = Array.from(doc.querySelectorAll('article.product-miniature'));
    const discounted = items[0];
    const target = discounted.querySelector('span.price')!;
    const sel = loosenSelector(items, relativeSelector(discounted, target), target);
    items.forEach((it) => expect(it.querySelector(sel)).toBe(it.querySelector('span.price')));
    const credit = discounted.querySelector('.upccr-lb strong')!;
    const creditSel = loosenSelector(items, relativeSelector(discounted, credit), credit);
    items.forEach((it) => expect(it.querySelector(creditSel)).toBe(it.querySelector('.upccr-lb strong')));
  });
});

describe('saved projects with stale field selectors', () => {
  it('repairs a selector that required a variant class at extraction time', () => {
    const doc = load(layout('Setups', `<div class="products">${[true, false, true].map((d, i) => `<article class="card"><div class="box${d ? ' new-price' : ''}"><span class="price">${i + 1} 000,00 MAD</span>${d ? '<span class="regular-price">9 999,00 MAD</span>' : ''}</div></article>`).join('')}</div>`));
    const fields = [
      newField({ name: 'Final Price', selector: ':scope > div.box.new-price > span.price', type: 'price' }),
      newField({ name: 'Original Price', selector: ':scope > div.box.new-price > span.regular-price', type: 'price' }),
    ];
    const rows = processed(doc, 'article.card', fields);
    expect(rows.map((r) => r['Final Price'])).toEqual(['1000', '2000', '3000']);
    expect(rows.map((r) => r['Original Price'])).toEqual(['9999', '', '9999']);
  });
});

describe('item pages', () => {
  it('reads JSON-LD paths through @graph and offer arrays', () => {
    const doc = load(productDetail(7));
    expect(readJsonLd(doc, 'Product:offers.price')).toBe(product(7).price);
    expect(readJsonLd(doc, 'Product:brand.name')).toBe('Initech');
    expect(readJsonLd(doc, 'Product:offers.availability')).toBe('InStock');
    expect(readJsonLd(doc, 'offers.priceCurrency')).toBe('USD');
    expect(readJsonLd(doc, 'Product:nope.price')).toBe('');
  });

  it('reads spec tables, definition lists and "Label: value" lines', () => {
    const doc = load(layout('x', '<table><tr><th>Weight</th><td>0.9 kg</td></tr></table><dl><dt>Origin:</dt><dd>Japan</dd></dl><ul><li>Processeur : i7-14700KF</li></ul>'));
    expect(readSpec(doc, 'weight')).toBe('0.9 kg');
    expect(readSpec(doc, 'Origin')).toBe('Japan');
    expect(readSpec(doc, 'Processeur')).toBe('i7-14700KF');
    expect(readSpec(doc, 'Missing')).toBe('');
  });

  it('analyzes an item page into reusable fields', () => {
    const doc = load(productDetail(7));
    const a = analyzeDetail(doc);
    const names = a.fields.map((f) => f.name);
    expect(names).toEqual(expect.arrayContaining(['Name', 'Brand', 'SKU', 'Price', 'Currency', 'Availability', 'Rating', 'Reviews', 'Weight', 'Color', 'Warranty', 'Origin']));
    expect(a.sample).toMatchObject({ Name: product(7).name, Brand: 'Initech', SKU: 'SS-0007', Price: String(Number(product(7).price)), Weight: '0.9 kg', Origin: 'Japan' });
    const other = load(productDetail(12));
    const rec = processRecord(extractItems(other, '', a.fields).records[0], a.fields, '').data;
    expect(rec).toMatchObject({ Name: product(12).name, SKU: 'SS-0012', Warranty: '1 years', Color: 'Black' });
  });
});

describe('pendingContent', () => {
  it('spots visible loading placeholders and ignores hidden ones', () => {
    const doc = load(layout('x', '<p id="loading">Loading…</p><div class="grid"></div>'));
    const rects = Element.prototype.getClientRects;
    Element.prototype.getClientRects = function () {
      return (this as HTMLElement).hidden ? ([] as unknown as DOMRectList) : ([{}] as unknown as DOMRectList);
    };
    try {
      expect(pendingContent(doc)).toBe(true);
      doc.getElementById('loading')!.hidden = true;
      expect(pendingContent(doc)).toBe(false);
      doc.body.insertAdjacentHTML('beforeend', '<span>Chargement...</span>');
      expect(pendingContent(doc)).toBe(true);
      doc.body.lastElementChild!.textContent = 'Loading screens and monitors for sale';
      expect(pendingContent(doc)).toBe(false);
    } finally {
      Element.prototype.getClientRects = rects;
    }
  });
});

describe('fast item pages', () => {
  it('downloads item pages in parallel and extracts from their HTML', async () => {
    const real = globalThis.fetch;
    let active = 0;
    let peak = 0;
    globalThis.fetch = (async (input: string) => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((r) => setTimeout(r, 20));
      active--;
      const id = Number(String(input).match(/(\d+)$/)?.[1]);
      if (id === 99) return new Response('nope', { status: 429 });
      if (id === 98) return new Response('<title>Just a moment...</title>', { status: 200, headers: { 'content-type': 'text/html' } });
      return new Response(productDetail(id).replace(/<img src="[^"]*"/, '<img src="../img/a.jpg"'), { status: 200, headers: { 'content-type': 'text/html' } });
    }) as typeof fetch;
    try {
      const fields = analyzeDetail(load(productDetail(1))).fields;
      fields.push({ ...fields[0], id: 'img', name: 'Pic', source: 'src', selector: '.product-detail img', type: 'image', attr: undefined });
      const urls = [1, 2, 3, 4, 5, 6].map((i) => `https://shop.test/p/product/${i}`);
      const res = await fetchDetails(urls, fields, 3, 0, 5000);
      expect(peak).toBe(3);
      expect(res.every((r) => r.ok)).toBe(true);
      expect(res.map((r) => processRecord(r.raw!, fields, r.url).data.SKU)).toEqual(['SS-0001', 'SS-0002', 'SS-0003', 'SS-0004', 'SS-0005', 'SS-0006']);
      expect(processRecord(res[0].raw!, fields, res[0].finalUrl ?? res[0].url).data.Pic).toBe('https://shop.test/p/img/a.jpg');
      const bad = await fetchDetails(['https://shop.test/product/99', 'https://shop.test/product/98', 'https://shop.test/product/3'], fields, 1, 0, 5000);
      expect(bad[0]).toMatchObject({ ok: false, status: 429 });
      expect(bad[1].blocked).toBeTruthy();
      expect(bad[2]).toMatchObject({ ok: false, error: 'Skipped after bot protection' });
    } finally {
      globalThis.fetch = real;
    }
  });
});
