const ADJ = ['Classic', 'Modern', 'Compact', 'Deluxe', 'Smart', 'Eco', 'Ultra', 'Vintage', 'Pro', 'Mini'];
const NOUN = ['Desk Lamp', 'Backpack', 'Coffee Grinder', 'Headphones', 'Water Bottle', 'Notebook', 'Keyboard', 'Plant Pot', 'Wall Clock', 'Throw Pillow', 'Speaker', 'Tea Kettle'];
const CITIES = ['Casablanca', 'Lyon', 'Toronto', 'Austin', 'Porto', 'Leeds', 'Rabat', 'Denver'];
const COMPANIES = ['Atlas Logistics', 'Blue Harbor Media', 'Cedar & Pine Studio', 'Delta Robotics', 'Evergreen Foods', 'Falcon Analytics', 'Granite Legal', 'Horizon Travel', 'Ivory Dental', 'Juniper Software', 'Kestrel Energy', 'Lumen Optics'];

export const PER_PAGE = 12;
export const PAGES = 5;

let priceBump = 0;
export function setPriceBump(n) {
  priceBump = Number(n) || 0;
}

export function product(id) {
  const name = `${ADJ[id % ADJ.length]} ${NOUN[(id * 7) % NOUN.length]}`;
  const price = (9.5 + ((id * 37) % 190) + (id % 4) * 0.25 - (id % 3 === 0 ? priceBump : 0)).toFixed(2);
  const rating = (3 + ((id * 13) % 20) / 10).toFixed(1);
  return { id, name, price, rating, stock: id % 6 === 0 ? 'Out of stock' : 'In stock' };
}

export function company(i) {
  const name = COMPANIES[i % COMPANIES.length] + (i >= COMPANIES.length ? ` ${Math.floor(i / COMPANIES.length) + 1}` : '');
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '');
  return {
    name,
    email: `contact@${slug}.example`,
    phone: `+1 (555) ${String(200 + i).padStart(3, '0')}-${String(1000 + i * 17).slice(-4)}`,
    website: `https://www.${slug}.example`,
    city: CITIES[i % CITIES.length],
  };
}

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function layout(title, body, script = '') {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)} – SmartScrape Test Site</title>
<style>
body{font-family:system-ui,sans-serif;margin:0;background:#f6f7f9;color:#1b2333}
header.site{background:#1b2333;color:#fff;padding:14px 24px}header.site a{color:#9fe0e6;margin-right:16px}
main{max-width:1100px;margin:24px auto;padding:0 24px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:16px}
.product-card{background:#fff;border:1px solid #e2e7ee;border-radius:10px;padding:14px}
.product-card img{width:100%;height:120px;object-fit:cover;background:#dfe7ee;border-radius:6px}
.product-card h3{font-size:16px;margin:10px 0 4px}.price{font-weight:700;color:#0e7c86}
.pagination{display:flex;gap:8px;margin:24px 0}.pagination a,.pagination span{padding:6px 12px;border:1px solid #cfd6df;border-radius:6px;background:#fff}
table{border-collapse:collapse;background:#fff;width:100%}td,th{border:1px solid #e2e7ee;padding:8px;text-align:left}
.feed-item{background:#fff;border:1px solid #e2e7ee;border-radius:8px;padding:14px;margin-bottom:10px}
button.more{padding:10px 18px;border-radius:8px;border:1px solid #0e7c86;background:#fff;color:#0e7c86;cursor:pointer}
</style></head><body><header class="site"><a href="/">Home</a><a href="/products">Products</a><a href="/table">Directory</a><a href="/contact">Contact</a></header><main>${body}</main>${script}</body></html>`;
}

function img(id) {
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' width='230' height='120'><rect width='100%' height='100%' fill='hsl(${(id * 47) % 360},45%,80%)'/></svg>`;
  return `data:image/svg+xml,${encodeURIComponent(svg)}`;
}

export function productCard(p) {
  return `<article class="product-card"><a href="/product/${p.id}"><img src="${img(p.id)}" alt="${esc(p.name)}"></a>
<h3 class="product-title"><a href="/product/${p.id}">${esc(p.name)}</a></h3>
<div class="price">$${p.price}</div><div class="rating">Rating ${p.rating} / 5</div><div class="stock">${p.stock}</div></article>`;
}

export function productsPage(page) {
  const p = Math.min(Math.max(1, page), PAGES);
  const items = [];
  for (let i = 0; i < PER_PAGE; i++) items.push(product((p - 1) * PER_PAGE + i + 1));
  const prev = p > 1 ? `<a href="/products?page=${p - 1}" rel="prev">‹ Previous</a>` : '';
  const next = p < PAGES ? `<a href="/products?page=${p + 1}" rel="next" class="next">Next ›</a>` : `<span class="next disabled" aria-disabled="true">Next ›</span>`;
  return layout(`Products page ${p}`, `<h1>Products</h1><p>Page ${p} of ${PAGES}</p><div class="grid">${items.map(productCard).join('')}</div><nav class="pagination">${prev}<span>Page ${p}</span>${next}</nav>`);
}

export function productDetail(id) {
  const p = product(id);
  const sku = `SS-${String(id).padStart(4, '0')}`;
  const brand = ['Acme', 'Northwind', 'Globex', 'Initech'][id % 4];
  const ld = { '@context': 'https://schema.org', '@graph': [{ '@type': 'BreadcrumbList', itemListElement: [] }, { '@type': 'Product', name: p.name, sku, brand: { '@type': 'Brand', name: brand }, offers: [{ '@type': 'Offer', price: p.price, priceCurrency: 'USD', availability: p.stock === 'In stock' ? 'https://schema.org/InStock' : 'https://schema.org/OutOfStock' }], aggregateRating: { '@type': 'AggregateRating', ratingValue: p.rating, reviewCount: 10 + id } }] };
  return layout(p.name, `<script type="application/ld+json">${JSON.stringify(ld)}</script><article class="product-detail"><h1>${esc(p.name)}</h1><img src="${img(p.id)}" alt=""><p class="price">${p.price}</p>
<p class="description">The ${esc(p.name)} is a durable everyday item. SKU ${sku}.</p><p>Published: 2024-03-${String((id % 27) + 1).padStart(2, '0')}</p>
<table class="specs"><tr><th>Weight</th><td>${(0.2 + (id % 9) / 10).toFixed(1)} kg</td></tr><tr><th>Color</th><td>${['Black', 'White', 'Teal', 'Sand'][id % 4]}</td></tr><tr><th>Warranty</th><td>${1 + (id % 3)} years</td></tr></table>
<dl class="meta"><dt>Origin</dt><dd>${['Portugal', 'Morocco', 'Canada', 'Japan'][id % 4]}</dd></dl></article>`);
}

export function jsItemsPage() {
  const items = Array.from({ length: 6 }, (_, i) => product(200 + i));
  return layout('JS item pages', `<h1>Products with JavaScript item pages</h1><div class="grid">${items.map((p) => productCard(p).replace(`/product/${p.id}`, `/product-js/${p.id}`)).join('')}</div>`);
}

export function productJsDetail(id) {
  const html = productDetail(id);
  const body = html.slice(html.indexOf('<script type="application/ld+json">'), html.lastIndexOf('</article>') + '</article>'.length);
  return layout('Loading product', '<main id="app"><p id="loading">Loading…</p></main>', `<script>setTimeout(()=>{document.getElementById('app').innerHTML=${JSON.stringify(body).replace(/<\//g, '<\\/')};const s=document.querySelector('#app script[type="application/ld+json"]');if(s){const n=document.createElement('script');n.type='application/ld+json';n.textContent=s.textContent;s.replaceWith(n);}},400);</script>`);
}

export function tablePage() {
  const rows = Array.from({ length: 24 }, (_, i) => company(i));
  return layout('Business directory', `<h1>Business directory</h1><table id="directory"><thead><tr><th>Company</th><th>Email</th><th>Phone</th><th>Website</th><th>City</th></tr></thead><tbody>${rows
    .map((c) => `<tr><td>${esc(c.name)}</td><td><a href="mailto:${c.email}">${c.email}</a></td><td>${c.phone}</td><td><a href="${c.website}">${c.website}</a></td><td>${c.city}</td></tr>`)
    .join('')}</tbody></table>`);
}

export function contactPage() {
  return layout('Contact', `<h1>Contact Us</h1><section class="contact"><p>Email: <a href="mailto:hello@smartscrape-test.example">hello@smartscrape-test.example</a></p>
<p>Sales: <a href="mailto:sales@smartscrape-test.example">sales@smartscrape-test.example</a></p><p>Phone: <a href="tel:+15551234567">+1 555 123 4567</a></p>
<address>221 Market Street, Suite 400, San Francisco, CA 94105</address></section>`);
}

function feedScript(mode, total) {
  const all = Array.from({ length: total }, (_, i) => product(100 + i));
  return `<script>
const DATA=${JSON.stringify(all)};let shown=0;const feed=document.getElementById('feed');
function card(p){return '<article class="product-card"><h3 class="product-title"><a href="/product/'+p.id+'">'+p.name+'</a></h3><div class="price">$'+p.price+'</div><div class="stock">'+p.stock+'</div></article>';}
function more(n){const next=DATA.slice(shown,shown+n);shown+=next.length;feed.insertAdjacentHTML('beforeend',next.map(card).join(''));return shown<DATA.length;}
${
  mode === 'js'
    ? `setTimeout(()=>{document.getElementById('loading').remove();more(DATA.length);},900);`
    : mode === 'loadMore'
      ? `more(10);const b=document.getElementById('more');b.addEventListener('click',()=>{b.disabled=true;b.textContent='Loading…';setTimeout(()=>{const left=more(10);b.disabled=false;b.textContent='Load more';if(!left)b.remove();},600);});`
      : `more(12);let busy=false;window.addEventListener('scroll',()=>{if(busy||shown>=DATA.length)return;if(window.innerHeight+window.scrollY>=document.body.scrollHeight-300){busy=true;setTimeout(()=>{more(12);busy=false;},500);}},{passive:true});`
}
</script>`;
}

export function jsPage() {
  return layout('JS-rendered products', `<h1>JavaScript-rendered products</h1><p id="loading">Loading…</p><div class="grid" id="feed"></div>`, feedScript('js', 18));
}

export function loadMorePage() {
  return layout('Load more', `<h1>Load more products</h1><div class="grid" id="feed"></div><p><button class="more" id="more">Load more</button></p>`, feedScript('loadMore', 40));
}

export function infinitePage() {
  return layout('Infinite scroll', `<h1>Infinite scroll products</h1><div class="grid" id="feed"></div>`, feedScript('scroll', 60));
}

export function indexPage() {
  const links = [
    ['/products', 'Paginated products (5 pages, rel=next)'],
    ['/products?page={page}', 'Same list for URL-pattern pagination: /products?page={page}'],
    ['/js', 'JavaScript-rendered list (900 ms delay)'],
    ['/load-more', '"Load more" button (40 items)'],
    ['/infinite', 'Infinite scroll (60 items)'],
    ['/table', 'HTML table: business directory'],
    ['/contact', 'Contact page: emails, phone, address'],
    ['/product/1', 'Product detail page'],
    ['/js-items', 'List whose item pages are built by JavaScript'],
    ['/private/secret', 'Blocked by robots.txt'],
    ['/sitemap.xml', 'Sitemap (product detail pages)'],
    ['/robots.txt', 'robots.txt'],
  ];
  return layout('Index', `<h1>SmartScrape test site</h1><ul>${links.map(([h, t]) => `<li><a href="${h.includes('{') ? '/products?page=1' : h}">${esc(t)}</a></li>`).join('')}</ul>`);
}

export function robotsTxt() {
  return 'User-agent: *\nDisallow: /private/\nCrawl-delay: 1\n';
}

export function sitemapXml(origin) {
  const urls = Array.from({ length: 20 }, (_, i) => `<url><loc>${origin}/product/${i + 1}</loc></url>`).join('');
  return `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">${urls}<url><loc>${origin}/contact</loc></url></urlset>`;
}

export function route(pathname, search, origin) {
  const q = new URLSearchParams(search);
  if (pathname === '/') return { type: 'text/html', body: indexPage() };
  if (pathname === '/__dev/bump') {
    setPriceBump(q.get('n'));
    return { type: 'text/plain', body: 'ok' };
  }
  if (pathname === '/products') return { type: 'text/html', body: productsPage(Number(q.get('page') || 1)) };
  const m = pathname.match(/^\/product\/(\d+)$/);
  if (m) return { type: 'text/html', body: productDetail(Number(m[1])) };
  if (pathname === '/table') return { type: 'text/html', body: tablePage() };
  if (pathname === '/js-items') return { type: 'text/html', body: jsItemsPage() };
  const mj = pathname.match(/^\/product-js\/(\d+)$/);
  if (mj) return { type: 'text/html', body: productJsDetail(Number(mj[1])) };
  if (pathname === '/contact') return { type: 'text/html', body: contactPage() };
  if (pathname === '/js') return { type: 'text/html', body: jsPage() };
  if (pathname === '/load-more') return { type: 'text/html', body: loadMorePage() };
  if (pathname === '/infinite') return { type: 'text/html', body: infinitePage() };
  if (pathname.startsWith('/private/')) return { type: 'text/html', body: layout('Private', '<h1>Private area</h1><p>Robots.txt disallows this page.</p>') };
  if (pathname === '/robots.txt') return { type: 'text/plain', body: robotsTxt() };
  if (pathname === '/sitemap.xml') return { type: 'application/xml', body: sitemapXml(origin) };
  return null;
}
