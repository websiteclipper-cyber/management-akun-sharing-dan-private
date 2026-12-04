import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import vm from 'node:vm';
import ts from 'typescript';

const { outputText } = ts.transpileModule(
  readFileSync(new URL('../app/api/buyer/auth/google/route.ts', import.meta.url), 'utf8'),
  { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } },
);

function loadRoute(fetch, signal = AbortSignal) {
  const context = {
    exports: {},
    URL,
    AbortSignal: signal,
    fetch,
    console: { warn() {} },
    process: { env: { NEXT_PUBLIC_SUPABASE_URL: 'https://project.supabase.test' } },
    require(name) {
      assert.equal(name, 'next/server');
      return { NextResponse: { json: (data, options) => Response.json(data, options) } };
    },
  };
  vm.runInNewContext(outputText, context);
  return context.exports.POST;
}

const startUrl = 'https://www.example.test/api/buyer/auth/google';
const googleUrl = 'https://accounts.google.com/o/oauth2/v2/auth?state=example';
const start = (origin = 'https://www.example.test') => new Request(startUrl, { method: 'POST', headers: { Origin: origin } });

test('starts one OAuth flow with an exact callback and returns the Google redirect without caching', async () => {
  let calls = 0;
  const post = loadRoute(async (url, options) => {
    calls++;
    assert.equal(url.origin, 'https://project.supabase.test');
    assert.equal(url.pathname, '/auth/v1/authorize');
    assert.equal(url.searchParams.get('provider'), 'google');
    assert.equal(url.searchParams.get('redirect_to'), 'https://www.example.test/buyer/login');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.signal.aborted, false);
    return new Response(null, { status: 302, headers: { Location: googleUrl } });
  });

  const response = await post(start());
  assert.equal(calls, 1);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await response.json(), { url: googleUrl });
});

test('converts upstream 522, invalid redirects, and network errors into a retryable login error', async () => {
  const failures = [
    () => new Response('private upstream HTML', { status: 522 }),
    () => new Response(null, { status: 302, headers: { Location: 'https://example.test/unexpected' } }),
    () => { throw new Error('private upstream error'); },
  ];
  for (const fail of failures) {
    const response = await loadRoute(fail)(start());
    assert.equal(response.status, 503);
    assert.match((await response.json()).error, /Silakan coba lagi/);
  }
});

test('keeps the browser origin when Next.js normalizes the request host', async () => {
  const post = loadRoute(async url => {
    assert.equal(url.searchParams.get('redirect_to'), 'http://127.0.0.1:3000/buyer/login');
    return new Response(null, { status: 302, headers: { Location: googleUrl } });
  });
  const request = new Request('http://localhost:3000/api/buyer/auth/google', {
    method: 'POST',
    headers: { Origin: 'http://127.0.0.1:3000', Host: '127.0.0.1:3000' },
  });
  assert.equal((await post(request)).status, 200);
});

test('aborts a stalled OAuth request and rejects a different request origin', async () => {
  const controller = new AbortController();
  let calls = 0;
  const post = loadRoute((_url, options) => {
    calls++;
    return new Promise((_resolve, reject) => {
      options.signal.addEventListener('abort', () => reject(options.signal.reason), { once: true });
      controller.abort(new Error('test timeout'));
    });
  }, {
    any: signals => AbortSignal.any(signals),
    timeout(ms) {
      assert.equal(ms, 8_000);
      return controller.signal;
    },
  });

  assert.equal((await post(start('https://different.test'))).status, 403);
  assert.equal(calls, 0);
  assert.equal((await post(start())).status, 503);
  assert.equal(calls, 1);
});
