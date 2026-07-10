import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { v4 as uuidv4 } from 'uuid';
import { AppError } from './errorHandler.js';

const UPLOAD_DIR   = process.env.UPLOAD_DIR || './uploads';
const MAX_SIZE_MB   = parseInt(process.env.MAX_FILE_SIZE_MB || '20');
const ALLOWED_TYPES = (process.env.ALLOWED_MIME_TYPES || 'application/pdf,image/jpeg,image/png,image/webp').split(',');

// Ensure upload subdirectories exist
['invoices', 'statements'].forEach((sub) => {
  fs.mkdirSync(path.join(UPLOAD_DIR, sub), { recursive: true });
});

function makeStorage(subDir) {
  return multer.diskStorage({
    destination: (req, file, cb) => {
      cb(null, path.join(UPLOAD_DIR, subDir));
    },
    filename: (req, file, cb) => {
      const ext  = path.extname(file.originalname);
      const name = `${uuidv4()}${ext}`;
      cb(null, name);
    },
  });
}

function fileFilter(req, file, cb) {
  if (ALLOWED_TYPES.includes(file.mimetype)) {
    cb(null, true);
  } else {
    cb(new AppError(`File type not allowed: ${file.mimetype}. Allowed: ${ALLOWED_TYPES.join(', ')}`, 400));
  }
}

export const uploadInvoices = multer({
  storage: makeStorage('invoices'),
  fileFilter,
  limits: { fileSize: MAX_SIZE_MB * 1024 * 1024 },
}).array('invoices', 20);          // up to 20 files per batch

export const uploadStatement = multer({
  storage: makeStorage('statements'),
  fileFilter,
  limits: { fileSize: MAX_SIZE_MB * 1024 * 1024 },
}).single('statement');
