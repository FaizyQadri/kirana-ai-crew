import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { once } from 'node:events';
import { config } from '../src/config.js';
import { ollama } from '../src/brains/llm.js';

test('Model ka tool call toota ho to JSON schema se dobara', async t => {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    seen.push(JSON.parse(raw));
    if (seen.length === 1) { res.statusCode = 500; return res.end('{"error":"XML syntax error"}'); }
    res.end(JSON.stringify({ message: { content: '{"tool":"khata_report","args":{},"reply":""}' } }));
  }).listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  config.ollama.url = `http://127.0.0.1:${server.address().port}`;
  const out = await ollama.chat({ system: 's', messages: [{ role: 'user', content: 'x' }], tools: [{ name: 'khata_report', description: 'd', input: { type: 'object', properties: {} } }] });
  assert.deepEqual(out.calls, [{ id: 'c0', name: 'khata_report', args: {} }]);
  assert.deepEqual(seen[1].format.properties.tool.enum, ['khata_report', 'none']);
});

test('Dobara poochhne par bhi jawab kata hua aaye to error nahi, khaali jawab', async t => {
  let n = 0;
  const server = http.createServer((req, res) => {
    req.resume();
    if (++n === 1) { res.statusCode = 500; return res.end('{"error":"XML syntax error"}'); }
    res.end(JSON.stringify({ message: { content: '{"tool":"khata_report","args":{"a":"kata hua' } }));
  }).listen(0, '127.0.0.1');
  t.after(() => { server.closeAllConnections(); server.close(); });
  await once(server, 'listening');
  config.ollama.url = `http://127.0.0.1:${server.address().port}`;
  const out = await ollama.chat({ system: 's', messages: [{ role: 'user', content: 'x' }], tools: [{ name: 'khata_report', description: 'd', input: { type: 'object', properties: {} } }] });
  assert.deepEqual(out, { text: '', calls: [] });
});
