import assert from 'node:assert/strict';
import { once } from 'node:events';
import test from 'node:test';
import express from 'express';
import { browserSession, clearBrowserSession, sendSession, sessionToken } from '../src/middleware/browserSession.js';

test('browser credentials use an HttpOnly cookie and require a trusted request context', async () => {
  const previous = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  const origin = 'https://store.example.test';
  const app = express();
  app.use(browserSession([origin]));
  app.post('/login', (req, res) => sendSession(req, res, 'test-token', { id: 'test-user' }));
  app.get('/session', (req, res) => res.json({ token: sessionToken(req) ?? null }));
  app.post('/logout', (req, res) => { clearBrowserSession(req, res); res.sendStatus(204); });
  const server = app.listen(0, '127.0.0.1');
  try {
    await once(server, 'listening');
    const base = 'http://127.0.0.1:' + server.address().port;
    const headers = { 'X-FreshNest-Client': 'browser', Origin: origin };
    const response = await fetch(base + '/login', { method: 'POST', headers });
    assert.deepEqual(await response.json(), { user: { id: 'test-user' } });
    const cookie = response.headers.get('set-cookie');
    for (const attribute of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/api']) assert.ok(cookie.includes(attribute));
    assert.equal(response.headers.get('cache-control'), 'no-store');
    const signedIn = await fetch(base + '/session', { headers: { ...headers, Cookie: cookie.split(';')[0] } });
    assert.deepEqual(await signedIn.json(), { token: 'test-token' });
    const cookieOnly = await fetch(base + '/session', { headers: { Cookie: cookie.split(';')[0] } });
    assert.deepEqual(await cookieOnly.json(), { token: null });
    for (const denied of [{ ...headers, Origin: 'https://other.example.test' }, { 'X-FreshNest-Client': 'browser' }]) {
      const reply = await fetch(base + '/logout', { method: 'POST', headers: denied });
      assert.equal(reply.status, 403);
    }
    const logout = await fetch(base + '/logout', { method: 'POST', headers });
    assert.match(logout.headers.get('set-cookie'), /^freshnest_browser=;/);
    const native = await fetch(base + '/login', { method: 'POST' });
    assert.equal((await native.json()).token, 'test-token');
    assert.equal(native.headers.get('set-cookie'), null);
  } finally {
    await new Promise(resolve => server.close(resolve));
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  }
});
