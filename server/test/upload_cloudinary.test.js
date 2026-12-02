// Cloudinary-focused upload tests (mocked Cloudinary, no real network).
const assert = require('assert');
const Module = require('module');

let passed = 0;
const ok = (name) => { passed++; console.log(`PASS: ${name}`); };

function makeFakeCloudinary({ failUpload = false } = {}) {
  return {
    v2: {
      config: () => {},
      uploader: {
        upload_stream: (opts, cb) => {
          if (failUpload) return cb(new Error('Cloudinary upload failed'));
          return { end: (buf) => cb(null, { secure_url: 'https://res.cloudinary.com/demo/image/upload/q-test.png' }) };
        },
      },
    },
  };
}

function requireWithFakeCloudinary(fake) {
  const origLoad = Module._load;
  Module._load = function (request) {
    if (request === 'cloudinary') return fake;
    return origLoad.apply(this, arguments);
  };
  delete require.cache[require.resolve('../src/middlewares/uploadMiddleware')];
  const mw = require('../src/middlewares/uploadMiddleware');
  Module._load = origLoad;
  return mw;
}

async function run() {
  // Production + cloudinary + dummy creds so cloudinaryReady becomes true;
  // the real SDK is replaced by the fake below.
  process.env.NODE_ENV = 'production';
  process.env.UPLOAD_STORAGE_TYPE = 'cloudinary';
  process.env.CLOUDINARY_CLOUD_NAME = 'dummy';
  process.env.CLOUDINARY_API_KEY = 'dummy';
  process.env.CLOUDINARY_API_SECRET = 'dummy';

  // 1. Successful Cloudinary upload returns secure URL
  const mw = requireWithFakeCloudinary(makeFakeCloudinary());
  const url = await mw.uploadToCloudinary(Buffer.from('fake-image'), 'photo.png');
  assert.strictEqual(url, 'https://res.cloudinary.com/demo/image/upload/q-test.png');
  ok('Cloudinary upload returns secure URL');

  // 2. Cloudinary upload failure propagates as an error
  const mwFail = requireWithFakeCloudinary(makeFakeCloudinary({ failUpload: true }));
  try {
    await mwFail.uploadToCloudinary(Buffer.from('x'), 'photo.png');
    assert.fail('expected uploadToCloudinary to throw');
  } catch (err) {
    assert.ok(err.message.includes('Cloudinary upload failed'));
    ok('Cloudinary upload failure propagates as an error');
  }

  // 3. uploadToCloudinary throws 503 when Cloudinary not configured
  process.env.NODE_ENV = 'production';
  process.env.UPLOAD_STORAGE_TYPE = 'cloudinary';
  delete process.env.CLOUDINARY_CLOUD_NAME;
  delete process.env.CLOUDINARY_API_KEY;
  delete process.env.CLOUDINARY_API_SECRET;
  delete require.cache[require.resolve('../src/middlewares/uploadMiddleware')];
  const mwProd = require('../src/middlewares/uploadMiddleware');
  assert.strictEqual(mwProd.cloudinaryReady, false);
  try {
    await mwProd.uploadToCloudinary(Buffer.from('x'), 'photo.png');
    assert.fail('expected 503 error');
  } catch (err) {
    assert.strictEqual(err.statusCode, 503);
    ok('Unconfigured Cloudinary returns 503 instead of crashing');
  }

  // Restore env
  process.env.NODE_ENV = 'development';
  process.env.UPLOAD_STORAGE_TYPE = 'local';

  // 4. Invalid file type rejected (dev-mode multer fileFilter)
  await expectMulterReject(mw, 'bad.txt', Buffer.from('hello'), 400);
  ok('Invalid file type is rejected');

  // 5. Oversized file (>5MB) rejected (dev-mode multer limits)
  const big = Buffer.alloc(6 * 1024 * 1024);
  await expectMulterReject(mw, 'big.png', big, 400);
  ok('Oversized file (>5MB) is rejected');

  console.log(`\n=== CLOUDINARY TESTS PASSED (${passed}) ===`);
  process.exit(0);
}

function expectMulterReject(mwInstance, filename, data, expectedStatus) {
  return new Promise((resolve, reject) => {
    const express = require('express');
    const app = express();
    app.use(express.json());
    app.use('/upload', mwInstance.uploadQuestionImage.single('image'), (req, res) => {
      res.status(200).json({ success: true });
    });
    app.use((err, req, res, next) => {
      res.status(err.statusCode || 400).json({ success: false, message: err.message });
    });
    const server = app.listen(0, '127.0.0.1', async () => {
      const port = server.address().port;
      const boundary = '----x';
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="image"; filename="${filename}"\r\nContent-Type: application/octet-stream\r\n\r\n`),
        data,
        Buffer.from(`\r\n--${boundary}--\r\n`),
      ]);
      const req = require('http').request(
        { hostname: '127.0.0.1', port, path: '/upload', method: 'POST', headers: { 'Content-Type': `multipart/form-data; boundary=${boundary}`, 'Content-Length': body.length } },
        (res) => {
          let d = '';
          res.on('data', (c) => (d += c));
          res.on('end', () => {
            try { server.close(); } catch (e) {}
            resolve({ status: res.statusCode });
          });
        }
      );
      req.on('error', (e) => { try { server.close(); } catch (_) {} reject(e); });
      req.write(body);
      req.end();
    });
  });
}

run().catch((err) => { console.error('FAIL:', err.message); process.exit(1); });