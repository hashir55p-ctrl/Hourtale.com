const STYLE = `
*{box-sizing:border-box}
body{margin:0;background:#F7F6F2;color:#1A1F1C;font-family:system-ui,sans-serif}
header{background:#14573F;color:#fff;padding:20px}
header h1{margin:0;font-size:22px}
header p{margin:4px 0 0;font-size:14px}
main{max-width:560px;margin:0 auto;padding:16px;display:flex;flex-direction:column;gap:12px}
h2{font-size:18px;margin:12px 0 0}
.card{background:#fff;border:1px solid #DDDAD0;border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:8px}
.row{display:flex;justify-content:space-between;align-items:center;gap:8px}
label{display:flex;flex-direction:column;gap:4px;font-size:14px}
input,select,textarea{font:inherit;font-size:16px;padding:12px;border:1px solid #8A938D;border-radius:10px;background:#fff}
button,.button{font:inherit;font-weight:700;min-height:44px;padding:10px 16px;border:0;border-radius:10px;background:#14573F;color:#fff;text-align:center;text-decoration:none}
button.plain{background:#fff;color:#14573F;border:1px solid #14573F}
.muted{color:#4F5A54;font-size:14px}
.error{color:#9B1C1C}
`;

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const json = (v) => JSON.stringify(v).replace(/</g, '\\u003c');

// Shared browser helpers. el() uses text nodes, so seller and buyer text is never run as HTML.
const HELPERS = `
const el = (tag, props = {}, ...kids) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids.filter((k) => k !== null && k !== undefined));
  return node;
};
const field = (text, props) => {
  const input = el(props.rows ? 'textarea' : 'input', props);
  return { input, label: el('label', {}, text, input) };
};
const api = async (path, body, method = 'POST') => {
  const res = await fetch(path, body === undefined && method === 'GET' ? {} : {
    method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {}),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'Something went wrong. Please try again.');
  return data;
};
const form = (button, onSubmit, ...fields) => {
  const error = el('div', { className: 'error', role: 'alert' });
  const submit = el('button', { type: 'submit' }, button);
  const f = el('form', { className: 'card' }, ...fields.map((x) => x.label || x), submit, error);
  f.onsubmit = async (e) => {
    e.preventDefault();
    error.textContent = '';
    submit.disabled = true;
    try { await onSubmit(); } catch (err) { error.textContent = err.message; }
    submit.disabled = false;
  };
  return f;
};
`;

const page = (title, body) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title><style>${STYLE}</style></head><body>${body}</body></html>`;

const SELLER_SCRIPT = `
const app = document.getElementById('app');

function login() {
  app.replaceChildren(el('p', {}, 'Sign in to create or manage your shop.'));
  if (!CLIENT_ID) {
    app.append(el('p', { className: 'error' }, 'Google sign-in is not set up yet. Add GOOGLE_CLIENT_ID in Cloudflare.'));
    return;
  }
  const box = el('div');
  const error = el('div', { className: 'error', role: 'alert' });
  app.append(box, error);
  const script = el('script', { src: 'https://accounts.google.com/gsi/client' });
  script.onload = () => {
    google.accounts.id.initialize({
      client_id: CLIENT_ID,
      callback: async (r) => {
        try { await api('/api/login', { credential: r.credential }); await load(); }
        catch (err) { error.textContent = err.message; }
      },
    });
    google.accounts.id.renderButton(box, { size: 'large', width: 280 });
  };
  document.head.append(script);
}

function shopForm(shop) {
  const name = field('Shop name', { value: shop?.name || '', required: true, maxLength: 60 });
  const slug = field('Link name (small letters, numbers, -)', { value: shop?.slug || '', required: true, maxLength: 30, disabled: !!shop, autocapitalize: 'none' });
  const area = field('Delivery area', { value: shop?.area || '', required: true, maxLength: 100 });
  const fee = field('Delivery charge (₹)', { type: 'number', min: 0, value: shop?.fee ?? 0, required: true });
  const upi = field('Your UPI ID (leave empty for cash only)', { value: shop?.upi || '', maxLength: 80, autocapitalize: 'none' });
  return form(shop ? 'Save shop' : 'Create my shop', async () => {
    await api('/api/shop', { name: name.input.value, slug: slug.input.value, area: area.input.value, fee: Number(fee.input.value), upi: upi.input.value });
    await load();
  }, name, slug, area, fee, upi);
}

function dashboard({ shop, products, orders }) {
  if (!shop) { app.replaceChildren(el('h2', {}, 'Create your shop'), shopForm()); return; }
  const link = location.origin + '/' + shop.slug;
  const copy = el('button', { className: 'plain', onclick: async () => { await navigator.clipboard.writeText(link); copy.textContent = 'Copied'; } }, 'Copy link');
  app.replaceChildren(el('div', { className: 'card' }, el('b', {}, shop.name), el('a', { href: link }, link), copy));

  app.append(el('h2', {}, 'Orders'));
  if (!orders.length) app.append(el('p', { className: 'muted' }, 'No orders yet.'));
  for (const o of orders) {
    const next = o.status === 'new' ? 'delivered' : 'new';
    app.append(el('div', { className: 'card' },
      el('div', { className: 'row' }, el('b', {}, o.buyer), el('b', {}, '₹' + o.total)),
      el('div', {}, o.items.map((i) => i.qty + ' × ' + i.name).join(', ')),
      el('div', { className: 'muted' }, o.phone + ' · ' + o.address),
      el('div', { className: 'muted' }, o.pay === 'upi' ? 'UPI: check your UPI app before delivering' : 'Cash on delivery'),
      el('button', { className: o.status === 'new' ? '' : 'plain', onclick: async () => { await api('/api/orders/' + o.id, { status: next }); await load(); } },
        o.status === 'new' ? 'Mark as delivered' : 'Delivered (tap to undo)')));
  }

  app.append(el('h2', {}, 'Products'));
  for (const p of products) {
    app.append(el('div', { className: 'card' }, el('div', { className: 'row' },
      el('span', {}, p.name + ' · ₹' + p.price),
      el('button', { className: 'plain', onclick: async () => { if (confirm('Remove ' + p.name + '?')) { await api('/api/products/' + p.id, {}, 'DELETE'); await load(); } } }, 'Remove'))));
  }
  const name = field('Product name', { required: true, maxLength: 80 });
  const price = field('Price (₹)', { type: 'number', min: 1, required: true });
  app.append(form('Add product', async () => {
    await api('/api/products', { name: name.input.value, price: Number(price.input.value) });
    await load();
  }, name, price));

  app.append(el('h2', {}, 'Shop settings'), shopForm(shop));
  app.append(el('button', { className: 'plain', onclick: async () => { await api('/api/logout'); login(); } }, 'Sign out'));
}

async function load() {
  try { dashboard(await api('/api/me', undefined, 'GET')); } catch { login(); }
}
load();
`;

export const sellerPage = (clientId) => page('Seller dashboard', `
<header><h1>Seller dashboard</h1><p>Your own shop link. 0% commission.</p></header>
<main id="app">Loading…</main>
<script>const CLIENT_ID = ${json(clientId || '')};${HELPERS}${SELLER_SCRIPT}</script>`);

const SHOP_SCRIPT = `
const app = document.getElementById('app');
const qty = {};
const sum = el('b', {});
const total = () => {
  const items = PRODUCTS.reduce((t, p) => t + p.price * (qty[p.id] || 0), 0);
  return items ? items + SHOP.fee : 0;
};
const update = () => { sum.textContent = 'Total with delivery: ₹' + total(); };

for (const p of PRODUCTS) {
  const count = el('b', {}, '0');
  const change = (d) => { qty[p.id] = Math.max(0, Math.min(99, (qty[p.id] || 0) + d)); count.textContent = qty[p.id]; update(); };
  app.append(el('div', { className: 'card' },
    el('div', { className: 'row' }, el('span', {}, p.name), el('b', {}, '₹' + p.price)),
    el('div', { className: 'row' },
      el('button', { type: 'button', className: 'plain', ariaLabel: 'Remove one ' + p.name, onclick: () => change(-1) }, '−'),
      count,
      el('button', { type: 'button', ariaLabel: 'Add one ' + p.name, onclick: () => change(1) }, '+'))));
}

if (!PRODUCTS.length) app.append(el('p', {}, 'No products yet.'));
else {
  const name = field('Your name', { required: true, maxLength: 60 });
  const phone = field('Phone number', { type: 'tel', required: true, maxLength: 15 });
  const address = field('Delivery address', { rows: 3, required: true, maxLength: 300 });
  const pay = el('select', {}, el('option', { value: 'cod' }, 'Cash on delivery'));
  if (SHOP.upi) pay.append(el('option', { value: 'upi' }, 'UPI to seller'));
  update();
  app.append(form('Place order', async () => {
    const items = PRODUCTS.filter((p) => qty[p.id]).map((p) => ({ id: p.id, qty: qty[p.id] }));
    const order = await api('/api/s/' + SHOP.slug + '/order', { items, buyer: name.input.value, phone: phone.input.value, address: address.input.value, pay: pay.value });
    app.replaceChildren(el('h2', {}, 'Order placed'), el('p', {}, 'Total ₹' + order.total + '. The seller will deliver your order.'));
    if (order.pay === 'upi') {
      const url = 'upi://pay?pa=' + encodeURIComponent(SHOP.upi) + '&pn=' + encodeURIComponent(SHOP.name) + '&am=' + order.total + '&cu=INR';
      app.append(el('p', {}, 'Pay the seller at UPI ID: ' + SHOP.upi), el('a', { className: 'button', href: url }, 'Open UPI app'));
    }
  }, sum, name, phone, address, el('label', {}, 'Payment', pay)));
}
`;

export const shopPage = (shop, products) => page(shop.name, `
<header><h1>${esc(shop.name)}</h1><p>Delivers in ${esc(shop.area)} · ₹${shop.fee} delivery</p></header>
<main id="app"></main>
<script>const SHOP = ${json(shop)};const PRODUCTS = ${json(products)};${HELPERS}${SHOP_SCRIPT}</script>`);

export const notFoundPage = () => page('Shop not found', '<main><h2>Shop not found</h2><p>Check the link and try again.</p></main>');
