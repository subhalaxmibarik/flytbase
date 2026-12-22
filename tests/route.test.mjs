import test from 'node:test';
import assert from 'node:assert/strict';
import { parseRoute, routeHash } from '../public/js/route.js';
const V = ['overview', 'live', 'fleet', 'alerts', 'footage', 'common', 'agents', 'reports', 'settings'];
test('route: every page parses from its own hash', () => { for (const v of V) assert.deepEqual(parseRoute(routeHash(v), V), { view: v, valid: true, raw: v }); });
test('route: empty hash is Overview and not an error', () => { for (const h of ['', '#', '#/', undefined, null]) assert.deepEqual(parseRoute(h, V), { view: 'overview', valid: true, raw: '' }); });
test('route: unknown pages fall back to Overview and are flagged', () => { for (const h of ['#/nope', '#/undo', '#nonsense', '#/../../etc', '#/overview/x', '#/javascript:alert(1)', '#//evil.com', '#/http://evil.com']) { const r = parseRoute(h, V); assert.equal(r.view, 'overview', h); assert.equal(r.valid, false, h); } });
test('route: case, trailing slash and a query tail are tolerated', () => { assert.equal(parseRoute('#/Fleet/', V).view, 'fleet'); assert.equal(parseRoute('#/alerts?x=1', V).view, 'alerts'); assert.equal(parseRoute('#alerts', V).view, 'alerts'); });
test('route: a hash can only ever name an in-app page', () => { assert.ok(routeHash('fleet').startsWith('#/')); assert.ok(!/[:/]{2}/.test(routeHash('fleet').slice(2))); });
import { readFileSync } from 'node:fs';
test('route: netlify.toml sends a plain /page path to its hash route, and only for real pages', () => {
  const toml = readFileSync(new URL('../netlify.toml', import.meta.url), 'utf8'), blocks = [...toml.matchAll(/\[\[redirects\]\]\s+from = "([^"]+)"\s+to = "([^"]+)"\s+status = (\d+)/g)].map(m => m.slice(1));
  assert.deepEqual(blocks.map(b => b[0].slice(1)).sort(), [...V].sort());
  for (const [from, to, status] of blocks) { assert.equal(to, '/#' + from); assert.equal(status, '302'); }
});
