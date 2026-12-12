// Runs the app against an in-memory SQLite database that stands in for Cloudflare D1.
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import worker from '../src/index.js';

const sqlite = new DatabaseSync(':memory:');
const DB = {
  prepare(sql) {
    let args = [];
    const q = {
      bind: (...a) => ((args = a), q),
      first: async () => sqlite.prepare(sql).get(...args) ?? null,
      all: async () => ({ results: sqlite.prepare(sql).all(...args) }),
      run: async () => sqlite.prepare(sql).run(...args),
    };
    return q;
  },
  batch: async (list) => Promise.all(list.map((q) => q.run())),
};
const env = { DB, GOOGLE_CLIENT_ID: 'test-client' };
// Fake Google's token check.
globalThis.fetch = async (u) => {
  const sub = new URL(u).searchParams.get('id_token');
  return Response.json({ sub, aud: 'test-client', iss: 'accounts.google.com', exp: String(Date.now() / 1000 + 60), email: sub + '@example.com' });
};

const ORIGIN = 'https://shop.example';
async function call(path, { body, method = body ? 'POST' : 'GET', cookie, origin = ORIGIN } = {}) {
  const res = await worker.fetch(new Request(ORIGIN + path, { method, headers: { origin, ...(cookie && { cookie }) }, body: body && JSON.stringify(body) }), env);
  const type = res.headers.get('content-type') || '';
  return { status: res.status, cookie: res.headers.get('set-cookie')?.split(';')[0], data: type.includes('json') ? await res.json() : await res.text() };
}
const login = async (who) => (await call('/api/login', { body: { credential: who } })).cookie;

const anu = await login('anu');
const ravi = await login('ravi');
const shop = { name: 'Anu Cakes <script>', slug: 'anu-cakes', area: 'Kochi', fee: 40, upi: 'anu@okbank' };
assert.equal((await call('/api/shop', { body: shop, cookie: anu })).status, 200);
assert.equal((await call('/api/shop', { body: shop, cookie: ravi })).status, 400, 'link name is unique');
assert.equal((await call('/api/shop', { body: { ...shop, slug: 'admin' }, cookie: ravi })).status, 400, 'reserved name');
assert.equal((await call('/api/products', { body: { name: 'Cake', price: 450 }, cookie: anu })).status, 200);
const id = (await call('/api/me', { cookie: anu })).data.products[0].id;

const page = await call('/anu-cakes');
assert.equal(page.status, 200);
assert.ok(!page.data.includes('Cakes <script>'), 'shop name is escaped');
assert.equal((await call('/nobody')).status, 404);

const order = { items: [{ id, qty: 2, price: 1 }], buyer: 'Meera', phone: '9876543210', address: 'MG Road', pay: 'upi' };
assert.deepEqual((await call('/api/s/anu-cakes/order', { body: order })).data, { total: 940, pay: 'upi' }, 'price comes from the database');
assert.equal((await call('/api/s/anu-cakes/order', { body: { ...order, items: [] } })).status, 400);
assert.equal((await call('/api/s/anu-cakes/order', { body: order, origin: 'https://evil.example' })).status, 403);

const orderId = (await call('/api/me', { cookie: anu })).data.orders[0].id;
await call('/api/shop', { body: { ...shop, slug: 'ravi-crafts' }, cookie: ravi });
await call('/api/orders/' + orderId, { body: { status: 'delivered' }, cookie: ravi });
await call('/api/products/' + id, { method: 'DELETE', cookie: ravi });
let me = (await call('/api/me', { cookie: anu })).data;
assert.equal(me.orders[0].status, 'new', 'other sellers cannot change orders');
assert.equal(me.products.length, 1, 'other sellers cannot remove products');
await call('/api/orders/' + orderId, { body: { status: 'delivered' }, cookie: anu });
assert.equal((await call('/api/me', { cookie: anu })).data.orders[0].status, 'delivered');
assert.equal((await call('/api/me')).status, 401);
await call('/api/logout', { body: {}, cookie: anu });
assert.equal((await call('/api/me', { cookie: anu })).status, 401);
console.log('All checks passed');
