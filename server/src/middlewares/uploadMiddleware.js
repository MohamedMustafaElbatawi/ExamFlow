const multer = require('multer');
const path = require('path');
const fs = require('fs');
const cloudinary = require('cloudinary').v2;

const UPLOADS_ROOT = path.join(__dirname, '../../uploads');

const isProduction = process.env.NODE_ENV === 'production';
// 'local' keeps disk storage (dev / self-hosted). Production must opt into a persistent provider.
const storageType = process.env.UPLOAD_STORAGE_TYPE || 'local';

let cloudinaryReady = false;
if (isProduction && storageType === 'cloudinary') {
  cloudinary.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
  cloudinaryReady =
    Boolean(process.env.CLOUDINARY_CLOUD_NAME) &&
    Boolean(process.env.CLOUDINARY_API_KEY) &&
    Boolean(process.env.CLOUDINARY_API_SECRET);
}

// Upload a buffer to Cloudinary and return the secure URL.
async function uploadToCloudinary(buffer, originalname) {
  if (!cloudinaryReady) {
    const err = new Error('Cloudinary is not configured.');
    err.statusCode = 503;
    err.code = STORAGE_NOT_CONFIGURED;
    throw err;
  }
  const ext = path.extname(originalname).toLowerCase();
  const publicId = `examflow/q-${Date.now()}-${Math.round(Math.random() * 1e9)}${ext}`;
  return new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      { folder: 'examflow/questions', public_id: publicId, resource_type: 'image' },
      (error, result) => {
        if (error) return reject(error);
        resolve(result.secure_url);
      }
    );
    stream.end(buffer);
  });
}

// Memory storage for Cloudinary (production). Files are streamed directly to
// Cloudinary and never written to the serverless filesystem.
const cloudinaryImageStorage = multer.memoryStorage();

const STORAGE_NOT_CONFIGURED = 'PERSISTENT_UPLOAD_STORAGE_NOT_CONFIGURED';

function ensureDir(dir) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
}

function isPersistentStorageConfigured() {
  // Development / self-hosted: local disk storage is acceptable.
  if (!isProduction) {
    return true;
  }
  // Production requires an explicitly configured persistent provider.
  return storageType === 's3' || storageType === 'cloudinary';
}

function storageNotConfiguredError() {
  const err = new Error(
    'Persistent upload storage is not configured for production. Set UPLOAD_STORAGE_TYPE (s3|cloudinary) or run with NODE_ENV != production for local disk storage.'
  );
  err.code = STORAGE_NOT_CONFIGURED;
  err.statusCode = 503;
  return err;
}

// Storage for question images
const questionImageStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    if (!isPersistentStorageConfigured()) {
      return cb(storageNotConfiguredError());
    }
    const dir = path.join(UPLOADS_ROOT, 'questions');
    try {
      ensureDir(dir);
      cb(null, dir);
    } catch (err) {
      cb(err);
    }
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `q-${uniqueSuffix}${ext}`);
  },
});

const imageFileFilter = (req, file, cb) => {
  const allowedExts = ['.jpg', '.jpeg', '.png', '.gif', '.webp'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowedExts.includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Only image files (.jpg, .jpeg, .png, .gif, .webp) are allowed'));
  }
};

const uploadQuestionImage = multer({
  storage:
    isProduction && storageType === 'cloudinary'
      ? cloudinaryImageStorage
      : questionImageStorage,
  limits: { fileSize: 5 * 1024 * 1024 }, // 5MB
  fileFilter: imageFileFilter,
});

// Storage for import files (Word & Excel)
const importFileStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    if (!isPersistentStorageConfigured()) {
      return cb(storageNotConfiguredError());
    }
    const dir = path.join(UPLOADS_ROOT, 'imports');
    try {
      ensureDir(dir);
      cb(null, dir);
    } catch (err) {
      cb(err);
    }
  },
  filename: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    const uniqueSuffix = `${Date.now()}-${Math.round(Math.random() * 1e9)}`;
    cb(null, `import-${uniqueSuffix}${ext}`);
  },
});

const importFileFilter = (req, file, cb) => {
  const allowedExts = ['.xlsx', '.docx'];
  const ext = path.extname(file.originalname).toLowerCase();
  if (allowedExts.includes(ext)) {
    cb(null, true);
  } else {
    cb(new Error('Only Excel (.xlsx) and Word (.docx) files are supported for question import'));
  }
};

const uploadImportFile = multer({
  storage: importFileStorage,
  limits: { fileSize: 15 * 1024 * 1024 }, // 15MB
  fileFilter: importFileFilter,
});

module.exports = {
  uploadQuestionImage,
  uploadImportFile,
  uploadToCloudinary,
  isPersistentStorageConfigured,
  cloudinaryReady,
  UPLOADS_ROOT,
  STORAGE_NOT_CONFIGURED,
};
