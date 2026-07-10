import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { createWorker } from 'tesseract.js';
import { logger } from '../utils/logger.js';

// pdf-parse is a CommonJS module — dynamic import needed in ESM
async function getPdfParse() {
  const mod = await import('pdf-parse/lib/pdf-parse.js');
  return mod.default;
}

const IMAGE_TYPES = ['.jpg', '.jpeg', '.png', '.webp'];
const PDF_TYPE    = '.pdf';

/**
 * Extract raw text from a PDF or image file.
 * Returns { text, pageCount, isImageBased }
 */
export async function extractText(filePath) {
  const ext = path.extname(filePath).toLowerCase();

  if (IMAGE_TYPES.includes(ext)) {
    return extractFromImage(filePath);
  }

  if (ext === PDF_TYPE) {
    return extractFromPdf(filePath);
  }

  throw new Error(`Unsupported file type: ${ext}`);
}

// ─── PDF extraction ───────────────────────────────────────────────────────────
async function extractFromPdf(filePath) {
  const pdfParse = await getPdfParse();
  const buffer   = fs.readFileSync(filePath);
  const data     = await pdfParse(buffer);

  // If the PDF has almost no text it's likely a scanned image-PDF
  const isImageBased = data.text.trim().length < 100;

  if (isImageBased) {
    logger.info(`PDF appears image-based, falling back to OCR: ${path.basename(filePath)}`);
    return extractFromImage(filePath);
  }

  logger.info(`PDF text extracted: ${data.numpages} pages, ${data.text.length} chars`);
  return { text: data.text, pageCount: data.numpages, isImageBased: false };
}

// ─── Image / scanned PDF OCR ──────────────────────────────────────────────────
async function extractFromImage(filePath) {
  logger.info(`Running OCR on: ${path.basename(filePath)}`);

  // Preprocess: upscale, grayscale, boost contrast, sharpen
  const preprocessedPath = filePath + '_preprocessed.png';
  try {
    const metadata = await sharp(filePath).metadata();
    const scale = metadata.dpi && metadata.dpi < 200 ? Math.ceil(200 / metadata.dpi) : 1;

    await sharp(filePath)
      .resize({ width: metadata.width * scale, withoutEnlargement: false })
      .grayscale()
      .normalise()
      .gamma(1.2)
      .sharpen({ sigma: 2, m1: 0, m2: 3 })
      .linear(1.4, -20)
      .png()
      .toFile(preprocessedPath);

    const worker = await createWorker('eng');
    try {
      const { data } = await worker.recognize(preprocessedPath);
      logger.info(`OCR complete: confidence ${data.confidence.toFixed(1)}%`);
      return { text: data.text, pageCount: 1, isImageBased: true };
    } finally {
      await worker.terminate();
    }
  } finally {
    fs.promises.unlink(preprocessedPath).catch(() => {});
  }
}
