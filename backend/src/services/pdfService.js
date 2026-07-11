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

  const metadata = await sharp(filePath).metadata();

  // Upscale so the text is large enough for Tesseract. Target ~300 DPI, or at
  // least a 2000px-wide image if DPI is unknown (common with phone photos).
  const targetDpi = 300;
  const scale = metadata.dpi && metadata.dpi > 0 && metadata.dpi < targetDpi
    ? Math.ceil(targetDpi / metadata.dpi)
    : (metadata.width && metadata.width < 2000 ? Math.ceil(2000 / metadata.width) : 1);

  const resized = sharp(filePath).resize({
    width: Math.round((metadata.width || 0) * scale) || undefined,
    withoutEnlargement: false,
  });

  // Try several preprocessing strategies — different scans respond to different
  // treatments (low contrast, noisy, shaded). Keep the one Tesseract is most
  // confident in.
  const variants = [
    {
      name: 'contrast',
      pipe: resized.clone().grayscale().normalise().linear(1.6, -30)
        .sharpen({ sigma: 1.5, m1: 0, m2: 2 }),
    },
    {
      name: 'binary',
      pipe: resized.clone().grayscale().normalise().linear(2.2, -45).threshold(160),
    },
    {
      name: 'denoise',
      pipe: resized.clone().grayscale().normalise().median(1)
        .linear(1.4, -20).sharpen({ sigma: 1, m1: 0, m2: 2 }),
    },
  ];

  const worker = await createWorker('eng');
  let best = { text: '', confidence: -1, name: null };

  try {
    for (const v of variants) {
      const buf = await v.pipe.png().toBuffer();
      const { data } = await worker.recognize(buf);
      logger.info(`OCR variant '${v.name}': confidence ${data.confidence.toFixed(1)}%`);
      if (data.confidence > best.confidence) {
        best = { text: data.text, confidence: data.confidence, name: v.name };
      }
    }
  } finally {
    await worker.terminate();
  }

  logger.info(`OCR complete (best=${best.name}): confidence ${best.confidence.toFixed(1)}%`);
  return { text: best.text, pageCount: 1, isImageBased: true };
}
