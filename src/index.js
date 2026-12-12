import { sellerPage, shopPage, notFoundPage } from './pages.js';

const SCHEMA = [
  'CREATE TABLE IF NOT EXISTS sessions (token TEXT PRIMARY KEY, owner TEXT NOT NULL, expires INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS shops (slug TEXT PRIMARY KEY, owner TEXT NOT NULL UNIQUE, email TEXT, name TEXT NOT NULL, area TEXT NOT NULL, fee INTEGER NOT NULL, upi TEXT, active INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS products (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL, name TEXT NOT NULL, price INTEGER NOT NULL)',
  'CREATE TABLE IF NOT EXISTS orders (id INTEGER PRIMARY KEY AUTOINCREMENT, slug TEXT NOT NULL, buyer TEXT NOT NULL, phone TEXT NOT NULL, address TEXT NOT NULL, items TEXT NOT NULL, total INTEGER NOT NULL, pay TEXT NOT NULL, status TEXT NOT NULL, created INTEGER NOT NULL)',
];
const RESERVED = ['api', 'admin', 'login', 'help', 'terms', 'privacy', 'static', 'shop', 'www'];
const MONTH = 30 * 24 * 60 * 60;
let ready = false;

class Fail extends Error {
  constructor(message, status = 400) { super(message); this.status = status; }
}

const reply = (data, status = 200, headers = {}) => Response.json(data, { status, headers: { 'cache-control': 'no-store', ...headers } });
const html = (body, status = 200) => new Response(body, { status, headers: { 'content-type': 'text/html;charset=utf-8', 'x-frame-options': 'DENY', 'x-content-type-options': 'nosniff' } });
const now = () => Math.floor(Date.now() / 1000);
const cookie = (value, age) => `session=${value}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${age}`;
const token = (request) => (request.headers.get('cookie') || '').match(/(?:^|;\s*)session=([\w-]+)/)?.[1];

function text(value, label, max, required = true) {
  const out = typeof value === 'string' ? value.trim() : '';
  if (required && !out) throw new Fail(`Enter ${label}.`);
  if (out.length > max) throw new Fail(`${label} is too long.`);
  return out;
}
function whole(value, label, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) throw new Fail(`Enter a valid ${label}.`);
  return value;
}

async function verifyGoogle(credential, env) {
  const res = await fetch('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(credential));
  const info = res.ok ? await res.json() : null;
  const valid = info && env.GOOGLE_CLIENT_ID && info.aud === env.GOOGLE_CLIENT_ID &&
    ['accounts.google.com', 'https://accounts.google.com'].includes(info.iss) && Number(info.exp) > now() && info.sub;
  if (!valid) throw new Fail('Google sign-in failed.', 401);
  return info;
}

async function api(request, env, url) {
  const db = env.DB;
  const method = request.method;
  const path = url.pathname.slice(5).split('/');
  if (method !== 'GET' && request.headers.get('origin') !== url.origin) throw new Fail('Not allowed.', 403);
  let body = {};
  if (method === 'POST') {
    const raw = await request.text();
    if (raw.length > 10000) throw new Fail('Request is too large.', 413);
    try { body = JSON.parse(raw || '{}') || {}; } catch { throw new Fail('Bad request.'); }
  }

  // Buyer order: no sign-in. Prices always come from the database.
  if (method === 'POST' && path[0] === 's' && path[2] === 'order') {
    const shop = await db.prepare('SELECT * FROM shops WHERE slug = ? AND active = 1').bind(path[1]).first();
    if (!shop) throw new Fail('Shop not found.', 404);
    if (!Array.isArray(body.items) || !body.items.length || body.items.length > 50) throw new Fail('Add at least one product.');
    const { results } = await db.prepare('SELECT id, name, price FROM products WHERE slug = ?').bind(shop.slug).all();
    const items = body.items.map((i) => {
      const product = results.find((p) => p.id === i?.id);
      if (!product) throw new Fail('A product is no longer available. Reload the page.');
      return { name: product.name, price: product.price, qty: whole(i.qty, 'quantity', 1, 99) };
    });
    const buyer = text(body.buyer, 'your name', 60);
    const phone = text(body.phone, 'your phone number', 15);
    if (!/^\+?\d{10,14}$/.test(phone.replace(/[\s-]/g, ''))) throw new Fail('Enter a valid phone number.');
    const address = text(body.address, 'your address', 300);
    const pay = body.pay === 'upi' && shop.upi ? 'upi' : 'cod';
    const total = items.reduce((t, i) => t + i.price * i.qty, shop.fee);
    await db.prepare('INSERT INTO orders (slug, buyer, phone, address, items, total, pay, status, created) VALUES (?,?,?,?,?,?,?,?,?)')
      .bind(shop.slug, buyer, phone, address, JSON.stringify(items), total, pay, 'new', now()).run();
    return reply({ total, pay });
  }

  if (method === 'POST' && path[0] === 'login') {
    const info = await verifyGoogle(String(body.credential || ''), env);
    const value = crypto.randomUUID();
    await db.prepare('DELETE FROM sessions WHERE expires < ?').bind(now()).run();
    await db.prepare('INSERT INTO sessions (token, owner, expires) VALUES (?,?,?)').bind(value, info.sub + '|' + (info.email || ''), now() + MONTH).run();
    return reply({ ok: true }, 200, { 'set-cookie': cookie(value, MONTH) });
  }

  // Everything below needs a signed-in seller.
  const session = token(request) && await db.prepare('SELECT owner FROM sessions WHERE token = ? AND expires > ?').bind(token(request), now()).first();
  if (!session) throw new Fail('Please sign in.', 401);
  const [owner, email] = session.owner.split('|');
  const shop = await db.prepare('SELECT * FROM shops WHERE owner = ?').bind(owner).first();

  if (method === 'POST' && path[0] === 'logout') {
    await db.prepare('DELETE FROM sessions WHERE token = ?').bind(token(request)).run();
    return reply({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
  }

  if (method === 'GET' && path[0] === 'me') {
    if (!shop) return reply({ shop: null, products: [], orders: [] });
    const products = (await db.prepare('SELECT id, name, price FROM products WHERE slug = ? ORDER BY id').bind(shop.slug).all()).results;
    const orders = (await db.prepare('SELECT * FROM orders WHERE slug = ? ORDER BY id DESC LIMIT 100').bind(shop.slug).all()).results
      .map((o) => ({ ...o, items: JSON.parse(o.items) }));
    return reply({ shop, products, orders });
  }

  if (method === 'POST' && path[0] === 'shop') {
    const name = text(body.name, 'a shop name', 60);
    const area = text(body.area, 'a delivery area', 100);
    const fee = whole(body.fee, 'delivery charge', 0, 10000);
    const upi = text(body.upi, 'UPI ID', 80, false);
    if (upi && !/^[\w.-]+@[a-zA-Z]+$/.test(upi)) throw new Fail('Enter a valid UPI ID, like name@bank.');
    if (shop) {
      await db.prepare('UPDATE shops SET name = ?, area = ?, fee = ?, upi = ? WHERE slug = ?').bind(name, area, fee, upi, shop.slug).run();
    } else {
      const slug = text(body.slug, 'a link name', 30).toLowerCase();
      if (!/^[a-z0-9][a-z0-9-]{2,29}$/.test(slug)) throw new Fail('Link name needs 3 to 30 small letters, numbers or -.');
      if (RESERVED.includes(slug) || await db.prepare('SELECT 1 FROM shops WHERE slug = ?').bind(slug).first()) throw new Fail('That link name is taken.');
      await db.prepare('INSERT INTO shops (slug, owner, email, name, area, fee, upi, created) VALUES (?,?,?,?,?,?,?,?)')
        .bind(slug, owner, email, name, area, fee, upi, now()).run();
    }
    return reply({ ok: true });
  }

  if (!shop) throw new Fail('Create your shop first.');

  if (method === 'POST' && path[0] === 'products') {
    const count = await db.prepare('SELECT COUNT(*) AS n FROM products WHERE slug = ?').bind(shop.slug).first();
    if (count.n >= 200) throw new Fail('You can add up to 200 products.');
    await db.prepare('INSERT INTO products (slug, name, price) VALUES (?,?,?)')
      .bind(shop.slug, text(body.name, 'a product name', 80), whole(body.price, 'price', 1, 1000000)).run();
    return reply({ ok: true });
  }
  if (method === 'DELETE' && path[0] === 'products') {
    await db.prepare('DELETE FROM products WHERE id = ? AND slug = ?').bind(Number(path[1]), shop.slug).run();
    return reply({ ok: true });
  }
  if (method === 'POST' && path[0] === 'orders') {
    const status = body.status === 'delivered' ? 'delivered' : 'new';
    await db.prepare('UPDATE orders SET status = ? WHERE id = ? AND slug = ?').bind(status, Number(path[1]), shop.slug).run();
    return reply({ ok: true });
  }
  throw new Fail('Not found.', 404);
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    try {
      if (!ready) {
        await env.DB.batch(SCHEMA.map((sql) => env.DB.prepare(sql)));
        ready = true;
      }
      if (url.pathname.startsWith('/api/')) return await api(request, env, url);
      if (url.pathname === '/') return html(sellerPage(env.GOOGLE_CLIENT_ID));
      const slug = url.pathname.slice(1).replace(/\/$/, '').toLowerCase();
      const shop = await env.DB.prepare('SELECT slug, name, area, fee, upi FROM shops WHERE slug = ? AND active = 1').bind(slug).first();
      if (!shop) return html(notFoundPage(), 404);
      const { results } = await env.DB.prepare('SELECT id, name, price FROM products WHERE slug = ? ORDER BY id').bind(slug).all();
      return html(shopPage(shop, results));
    } catch (err) {
      if (err instanceof Fail) return reply({ error: err.message }, err.status);
      console.error(err);
      return reply({ error: 'Something went wrong. Please try again.' }, 500);
    }
  },
};
