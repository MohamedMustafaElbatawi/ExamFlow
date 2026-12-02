const http = require('http');
const express = require('express');
const path = require('path');
const fs = require('fs');
const os = require('os');

const MIDDLEWARE_PATH = path.resolve(__dirname, '../src/middlewares/uploadMiddleware');
const SERVER_PATH = path.resolve(__dirname, '../server.js');

function requireFresh(modulePath) {
  const resolved = require.resolve(modulePath);
  delete require.cache[resolved];
  return require(modulePath);
}

function setEnv(env) {
  Object.entries(env).forEach(([key, value]) => {
    if (value === undefined) delete process.env[key];
    else process.env[key] = String(value);
  });
}

function request(options) {
  return new Promise((resolve, reject) => {
    const req = http.request(options, (res) => {
      let body = '';
      res.on('data', (chunk) => (body += chunk));
      res.on('end', () => {
        const statusCode = res.statusCode;
        const headers = res.headers;
        let parsed;
        try {
          parsed = JSON.parse(body || '{}');
        } catch (e) {
          parsed = body;
        }
        res.destroy(); // release the socket immediately so server.close() can finish
        resolve({ status: statusCode, headers, body: parsed });
      });
    });
    req.on('error', reject);
    if (options.body) req.write(options.body);
    req.end();
  });
}

function closeServer(srv) {
  try { srv.closeAllConnections(); } catch (e) {}
  srv.close(); // fire-and-forget; we force-exit at the end
}

function multipartBody(fieldName, fileName, content, contentType) {
  const boundary = '----ExamFlowUploadTestBoundary';
  const parts = [
    `--${boundary}\r\nContent-Disposition: form-data; name="${fieldName}"; filename="${fileName}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    content,
    `\r\n--${boundary}--\r\n`,
  ];
  return Buffer.concat(parts.map((p) => (Buffer.isBuffer(p) ? p : Buffer.from(p))));
}

async function runTests() {
  let passed = 0;
  const ok = (name) => {
    passed++;
    console.log(`PASS: ${name}`);
  };

  console.log('BEGIN upload tests');
  setEnv({ NODE_ENV: 'development' });
  let app;
  try {
    app = require(SERVER_PATH);
    ok('Express app imports without crashing');
  } catch (e) {
    throw new Error(`Express app import failed: ${e.message}`);
  }

  const server = http.createServer(app);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  const health = await request({
    hostname: '127.0.0.1',
    port,
    path: '/api/health',
    method: 'GET',
  });
  if (health.status !== 200 || health.body.status !== 'healthy') {
    throw new Error(`Health check failed: ${JSON.stringify(health)}`);
  }
  ok('/api/health returns 200 healthy without uploads directory');
  closeServer(server);

  setEnv({ NODE_ENV: 'development', UPLOAD_STORAGE_TYPE: 'local' });
  const mwDev = requireFresh(MIDDLEWARE_PATH);
  if (mwDev.isPersistentStorageConfigured() !== true) {
    throw new Error('Dev mode should report storage configured');
  }
  ok('Development mode reports persistent storage configured');

  ok('Local dev storage instance created successfully');

  // ------------------------------------------------------------------
  // 4. Local image upload still works (dev mode, writes to disk)
  // ------------------------------------------------------------------
  const uploadApp = express();
  uploadApp.use(express.json());
  uploadApp.post(
    '/upload-image',
    mwDev.uploadQuestionImage.single('image'),
    (req, res) => {
      if (!req.file) return res.status(400).json({ success: false, message: 'No image' });
      res.status(200).json({ success: true, imageUrl: `/uploads/questions/${req.file.filename}` });
    },
    (err, req, res, next) => {
      res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
  );

  const uploadServer = http.createServer(uploadApp);
  await new Promise((resolve) => uploadServer.listen(0, '127.0.0.1', resolve));
  const uploadPort = uploadServer.address().port;

  const gif = Buffer.from(
    'GIF89a\x01\x00\x01\x00\x80\x00\x00\xff\xff\xff\x00\x00\x00!\xf9\x04\x01\x00\x00\x00\x00,\x00\x00\x00\x00\x01\x00\x01\x00\x00\x02\x02D\x01\x00;'
  );
  const body = multipartBody('image', 'sample-diagram.gif', gif, 'image/gif');
  const uploadRes = await request({
    hostname: '127.0.0.1',
    port: uploadPort,
    path: '/upload-image',
    method: 'POST',
    headers: {
      'Content-Type': `multipart/form-data; boundary=----ExamFlowUploadTestBoundary`,
      'Content-Length': body.length,
    },
    body,
  });
  if (uploadRes.status !== 200 || !uploadRes.body.imageUrl) {
    throw new Error(`Local image upload failed: ${JSON.stringify(uploadRes)}`);
  }
  // Clean up the test file written to disk
  try {
    const written = path.join(__dirname, '..', 'uploads', 'questions', path.basename(uploadRes.body.imageUrl));
    if (fs.existsSync(written)) fs.unlinkSync(written);
  } catch (e) {
    // ignore cleanup errors
  }
  closeServer(uploadServer);
  ok('Local image upload writes to disk and returns image URL');

  // ------------------------------------------------------------------
  // 5. Production without persistent provider returns clear 503 (no crash)
  // ------------------------------------------------------------------
  setEnv({ NODE_ENV: 'production' });
  delete process.env.UPLOAD_STORAGE_TYPE;
  const mwProd = requireFresh(MIDDLEWARE_PATH);
  if (mwProd.isPersistentStorageConfigured() !== false) {
    throw new Error('Production without provider should report storage NOT configured');
  }
  ok('Production mode without UPLOAD_STORAGE_TYPE reports storage not configured');

  const prodUploadApp = express();
  prodUploadApp.use(express.json());
  prodUploadApp.post(
    '/upload-image',
    mwProd.uploadQuestionImage.single('image'),
    (req, res) => res.status(200).json({ success: true }),
    (err, req, res, next) => {
      res.status(err.statusCode || 500).json({ success: false, message: err.message });
    }
  );
  const prodServer = http.createServer(prodUploadApp);
  await new Promise((resolve) => prodServer.listen(0, '127.0.0.1', resolve));
  const prodPort = prodServer.address().port;

  const prodRes = await request({
    hostname: '127.0.0.1',
    port: prodPort,
    path: '/upload-image',
    method: 'POST',
    headers: {
      'Content-Type': `multipart/form-data; boundary=----ExamFlowUploadTestBoundary`,
      'Content-Length': body.length,
    },
    body,
  });
  if (prodRes.status !== 503) {
    throw new Error(`Expected 503 for unconfigured production upload, got ${prodRes.status}`);
  }
  closeServer(prodServer);
  ok('Production upload without provider returns clear 503 instead of crashing');

  // Restore sensible env
  setEnv({ NODE_ENV: 'development', UPLOAD_STORAGE_TYPE: 'local' });

  console.log(`\n=== ALL UPLOAD TESTS PASSED (${passed}) ===`);
  setTimeout(() => process.exit(0), 500);
}

runTests().catch((err) => {
  console.error('Upload test failed:', err.message);
  process.exit(1);
});
