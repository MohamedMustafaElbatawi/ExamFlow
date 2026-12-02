const http = require('http');

let passed = 0;
const ok = (name) => { passed++; console.log(`PASS: ${name}`); };

function setEnv(env) {
  Object.entries(env).forEach(([key, value]) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = String(value);
  });
}

function startServer(app) {
  return new Promise((resolve) => {
    const srv = app.listen(0, '127.0.0.1', () => resolve(srv));
  });
}

function closeServer(srv) {
  return new Promise((resolve) => srv.close(resolve));
}

function portOf(srv) {
  return srv.address().port;
}

function getRequest(port, path) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: '127.0.0.1', port, path, method: 'GET' },
      (res) => {
        let body = '';
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          let json;
          try {
            json = JSON.parse(body || '{}');
          } catch (e) {
            json = body;
          }
          resolve({ status: res.statusCode, body: json });
        });
      }
    );
    req.on('error', reject);
    req.end();
  });
}

async function run() {
  // Require once; route handlers read process.env at request time.
  const app = require('../server');

  // ---------------------------------------------------------------
  // 1. Local development: NODE_ENV=development -> 'development'
  // ---------------------------------------------------------------
  setEnv({ NODE_ENV: 'development', VERCEL_ENV: undefined });
  const srv1 = await startServer(app);
  const r1 = await getRequest(portOf(srv1), '/api/health');
  await closeServer(srv1);
  if (r1.status !== 200) throw new Error(`Health failed: ${JSON.stringify(r1)}`);
  if (r1.body.environment !== 'development') {
    throw new Error(`Expected development, got ${JSON.stringify(r1.body.environment)}`);
  }
  ok('Local dev (NODE_ENV=development) reports development');

  // ---------------------------------------------------------------
  // 2. Explicit production: NODE_ENV=production -> 'production'
  // ---------------------------------------------------------------
  setEnv({ NODE_ENV: 'production', VERCEL_ENV: undefined });
  const srv2 = await startServer(app);
  const r2 = await getRequest(portOf(srv2), '/api/health');
  await closeServer(srv2);
  if (r2.body.environment !== 'production') {
    throw new Error(`Expected production, got ${JSON.stringify(r2.body.environment)}`);
  }
  ok('Explicit production (NODE_ENV=production) reports production');

  // ---------------------------------------------------------------
  // 3. Vercel production: NODE_ENV unset, VERCEL_ENV=production -> 'production'
  // ---------------------------------------------------------------
  setEnv({ NODE_ENV: undefined, VERCEL_ENV: 'production' });
  const srv3 = await startServer(app);
  const r3 = await getRequest(portOf(srv3), '/api/health');
  await closeServer(srv3);
  if (r3.body.environment !== 'production') {
    throw new Error(`Expected production, got ${JSON.stringify(r3.body.environment)}`);
  }
  ok('Vercel production (VERCEL_ENV=production, no NODE_ENV) reports production');

  // ---------------------------------------------------------------
  // 4. Vercel preview: NODE_ENV unset, VERCEL_ENV=preview -> 'development'
  // ---------------------------------------------------------------
  setEnv({ NODE_ENV: undefined, VERCEL_ENV: 'preview' });
  const srv4 = await startServer(app);
  const r4 = await getRequest(portOf(srv4), '/api/health');
  await closeServer(srv4);
  if (r4.body.environment !== 'development') {
    throw new Error(`Expected development, got ${JSON.stringify(r4.body.environment)}`);
  }
  ok('Vercel preview (VERCEL_ENV=preview) reports development');

  // Restore sensible env
  setEnv({ NODE_ENV: 'development', VERCEL_ENV: undefined });

  console.log(`\n=== HEALTH TESTS PASSED (${passed}) ===`);
  process.exit(0);
}

run().catch((err) => {
  console.error('FAIL:', err.message);
  process.exit(1);
});