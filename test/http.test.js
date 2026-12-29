import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { openDb } from '../src/db.js';
import { createApp } from '../src/server.js';

const RULES = { id: 'rules', label: () => 'rules' };

test('HTTP: PIN, lock, host aur CSRF suraksha', async t => {
  const db = openDb(':memory:');
  const brains = { list: async () => ({ list: [{ id: 'rules', ready: true }], active: 'rules' }), get: () => RULES };
  const { server } = createApp({ db, brains, pin: '4321' });
  server.listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (p, b, type = 'application/json') => fetch(base + p, { method: 'POST', headers: { 'content-type': type }, body: JSON.stringify(b) });
  const lines = (await (await post('/api/chat', { text: 'kam stock mangwa do' })).text()).trim().split('\n').map(l => JSON.parse(l));
  const id = lines.at(-1).state.approvals[0].id;
  assert.equal((await post('/api/decision', { id, approve: true })).status, 403);
  assert.equal((await post('/api/decision', { id, approve: true, pin: '4321' })).status, 200);
  assert.equal((await post('/api/cart', { sku: 'MLK500', qty: 1 }, 'text/plain')).status, 415);
  assert.equal((await post('/api/cart', { sku: 'MLK500', qty: 999 })).status, 409);
  for (let i = 0; i < 5; i++) await post('/api/reset', { pin: 'x' });
  assert.equal((await post('/api/reset', { pin: '4321' })).status, 429);
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/..%2f.env')).status, 404);
});
