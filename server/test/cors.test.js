const http = require('http');

let passed = 0;
const ok = (name) => { passed++; console.log(`PASS: ${name}`); };

const APP_ORIGIN = 'https://exam-flow-lyart.vercel.app';
const LOCAL_ORIGIN = 'http://localhost:5173';
const BAD_ORIGIN = 'https://evil.example.com';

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

function request(options, body) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let data = '';
      res.on('data', (chunk) => (data += chunk));
      res.on('end', () => {
        resolve({ status: res.statusCode, headers: res.headers, body: data });
      });
    });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

async function run() {
  const app = require('../server');
  const srv = await startServer(app);
  const port = portOf(srv);

  const baseHeaders = {
    'Content-Type': 'application/json',
  };

  // ---------------------------------------------------------------
  // 1. OPTIONS preflight from deployed frontend origin -> allowed
  // ---------------------------------------------------------------
  {
    const res = await request({
      hostname: '127.0.0.1', port, path: '/api/auth/login', method: 'OPTIONS',
      headers: {
        Origin: APP_ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, Authorization',
      },
    });
    if (res.headers['access-control-allow-origin'] !== APP_ORIGIN) {
      throw new Error(`Expected ACAO ${APP_ORIGIN}, got ${res.headers['access-control-allow-origin']}`);
    }
    if (res.headers['access-control-allow-credentials'] !== 'true') {
      throw new Error(`Expected credentials true, got ${res.headers['access-control-allow-credentials']}`);
    }
    ok('OPTIONS preflight from deployed frontend origin allowed with correct ACAO');
  }

  // ---------------------------------------------------------------
  // 2. OPTIONS preflight from localhost origin -> allowed
  // ---------------------------------------------------------------
  {
    const res = await request({
      hostname: '127.0.0.1', port, path: '/api/auth/login', method: 'OPTIONS',
      headers: {
        Origin: LOCAL_ORIGIN,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type',
      },
    });
    if (res.headers['access-control-allow-origin'] !== LOCAL_ORIGIN) {
      throw new Error(`Expected ACAO ${LOCAL_ORIGIN}, got ${res.headers['access-control-allow-origin']}`);
    }
    ok('OPTIONS preflight from localhost origin allowed');
  }

  // ---------------------------------------------------------------
  // 3. POST /auth/login from deployed frontend origin -> ACAO present
  //    (may 500 without MongoDB, but CORS header must still be set)
  // ---------------------------------------------------------------
  {
    const res = await request({
      hostname: '127.0.0.1', port, path: '/api/auth/login', method: 'POST',
      headers: { ...baseHeaders, Origin: APP_ORIGIN },
      body: JSON.stringify({ email: 'a@b.com', password: 'x' }),
    });
    if (res.headers['access-control-allow-origin'] !== APP_ORIGIN) {
      throw new Error(`POST ACAO expected ${APP_ORIGIN}, got ${res.headers['access-control-allow-origin']}`);
    }
    ok('POST /auth/login from deployed frontend origin includes correct ACAO');
  }

  // ---------------------------------------------------------------
  // 4. Disallowed origin -> not echoed as ACAO (CORS rejected)
  // ---------------------------------------------------------------
  {
    const res = await request({
      hostname: '127.0.0.1', port, path: '/api/auth/login', method: 'OPTIONS',
      headers: {
        Origin: BAD_ORIGIN,
        'Access-Control-Request-Method': 'POST',
      },
    });
    const acao = res.headers['access-control-allow-origin'];
    if (acao === BAD_ORIGIN) {
      throw new Error('Disallowed origin was reflected as ACAO — CORS misconfigured');
    }
    ok('Disallowed origin not reflected as Access-Control-Allow-Origin');
  }

  await closeServer(srv);

  console.log(`\n=== CORS TESTS PASSED (${passed}) ===`);
  process.exit(0);
}

run().catch((err) => {
  console.error('FAIL:', err.message);
  process.exit(1);
});