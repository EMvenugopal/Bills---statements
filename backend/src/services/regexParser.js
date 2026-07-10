function normalise(text) {
  return text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\x00/g, '')
    .replace(/[‐–—]/g, '-')
    .replace(/[•·●]/g, ' ')
    .replace(/[|¦]/g, ' ')
    .replace(/\s{3,}/g, '  ')
    // OCR label corruption fixes
    .replace(/\bGSTNUN\b|\bGSTINUN\b/gi, 'GSTIN')
    .replace(/\bINV[O0][I1]?CE\b/gi, 'INVOICE')
    .replace(/\bPAN\s*No\.?\b/gi, 'PAN No')
    .trim();
}

function firstMatch(text, ...patterns) {
  for (const pattern of patterns) {
    const m = text.match(pattern);
    if (m) return (m[1] ?? m[0])?.trim() ?? null;
  }
  return null;
}

function parseAmount(str) {
  if (!str) return null;
  // Handle ₹ (unicode U+20B9), Rs, Rs., commas, spaces
  const cleaned = String(str)
    .replace(/₹|Rs\.?|INR/gi, '')
    .replace(/,/g, '')
    .replace(/\s/g, '')
    .trim();
  if (cleaned === '' || cleaned === '-') return null;
  const val = parseFloat(cleaned);
  return isNaN(val) ? null : val;
}

function parseDate(str) {
  if (!str) return null;
  const s = str.trim();

  // dd-mm-yyyy or dd/mm/yyyy or dd.mm.yyyy
  const dmy = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/);
  if (dmy) return new Date(`${dmy[3]}-${dmy[2].padStart(2,'0')}-${dmy[1].padStart(2,'0')}`);

  // dd-Mon-yyyy or dd-Mon-yy  e.g. 01-Jan-2024 or 14-May-26
  const dMonY = s.match(/(\d{1,2})[-\s]([A-Za-z]{3,9})[-\s](\d{2,4})/);
  if (dMonY) {
    let year = dMonY[3];
    if (year.length === 2) year = '20' + year;
    const d = new Date(`${dMonY[2]} ${dMonY[1]}, ${year}`);
    if (!isNaN(d)) return d;
  }

  // yyyy-mm-dd (ISO)
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) return new Date(s);

  return null;
}

// ─── GSTIN ────────────────────────────────────────────────────────────────────
// Strict: follows exact GSTIN format
const GSTIN_RE = /\b(\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}Z[A-Z\d]{1})\b/g;
// OCR-tolerant: allows 0↔O, 1↔I, 5↔S, 8↔B in letter positions, and letters in digit positions
const GSTIN_OCR_RE = /\b(\d{2}[A-Z0-9]{5}[A-Z0-9]{4}[A-Z0-9]{1}[A-Z0-9]{1}[Z2][A-Z0-9]{1})\b/g;
// Label-based: look for "GSTIN" followed by any 10-20 alphanumeric chars
const GSTIN_LABEL_RE = /GST(?:IN| No\.?| Number|\/UIN|IN\/UIN)\s*[:\-]?\s*([A-Z0-9]{10,20})/gi;

function findAllGSTINs(text) {
  const upper = text.toUpperCase();
  const strict = [...upper.matchAll(GSTIN_RE)].map(m => m[1]);
  const ocr = [...upper.matchAll(GSTIN_OCR_RE)].map(m => m[1]);
  const seen = new Set(strict);
  const all = strict.concat(ocr.filter(g => !seen.has(g) && g.length === 15));

  // If nothing found via patterns, try label-based extraction
  if (all.length === 0) {
    const labelMatches = [...text.matchAll(GSTIN_LABEL_RE)];
    for (const m of labelMatches) {
      const g = m[1].toUpperCase();
      if (g.length >= 10 && g.length <= 20 && !seen.has(g)) {
        all.push(g);
        seen.add(g);
      }
    }
  }
  return all;
}

// ─── Header extraction ────────────────────────────────────────────────────────

function extractHeader(text) {
  const invoiceNumber = firstMatch(text,
    /Invoice\s*(?:No|Number|#|Num)[\s.:\-]*([A-Z0-9][A-Z0-9\-\/]{2,35})/i,
    /Invoice\s*No\.?\s*[:.\-]?\s*([A-Z0-9][A-Z0-9\-\/]{2,35})/i,
    /Bill\s*(?:No|Number|#)[\s.:\-]*([A-Z0-9][A-Z0-9\-\/]{2,35})/i,
    /Tax\s*Invoice\s*(?:No|#)[\s.:\-]*([A-Z0-9][A-Z0-9\-\/]{2,35})/i,
    /(?:DLR\s*)?INVOICE\s*(?:No|#)[\s.:\-]*([A-Z0-9][A-Z0-9\-\/]{2,35})/i,
    /SAP\s*INVOICE\s*(?:No|#)[\s.:\-]*([A-Z0-9][A-Z0-9\-\/]{2,35})/i,
    /Reference\s*(?:No|#)?[\s.:\-]*([A-Z0-9][A-Z0-9\-\/]{2,35})/i,
    /(?:Invoice|Inv)\s*#?\s*[:.\-]\s*([A-Z0-9][A-Z0-9\-\/]{2,35})/i,
    /(?:No|Number)\s*[:.\-]\s*([A-Z0-9][A-Z0-9\-\/]{2,35})/i,
  );

  const invoiceDateStr = firstMatch(text,
    /Invoice\s*Date[\s.:]*(\d{1,2}[-\/. ][A-Za-z0-9]{1,3}[-\/. ]\d{2,4})/i,
    /INVOICE\s*DATE[\s.:]*(\d{1,2}[-\/. ][A-Za-z0-9]{1,3}[-\/. ]\d{2,4})/i,
    /Bill\s*Date[\s.:]*(\d{1,2}[-\/. ][A-Za-z0-9]{1,3}[-\/. ]\d{2,4})/i,
    /Dated?[\s.:]*(\d{1,2}[-\/. ][A-Za-z0-9]{1,3}[-\/. ]\d{2,4})/i,
    /Date[\s.:]+(\d{1,2}[-\/. ]\d{1,2}[-\/. ]\d{4})/i,
    /Date\s*Time[\s.:]*(\d{1,2}[-\/. ][A-Za-z0-9]{1,3}[-\/. ]\d{2,4})/i,
    /Date\s*of\s*Issue[\s.:]*(\d{1,2}[-\/. ][A-Za-z0-9]{1,3}[-\/. ]\d{2,4})/i,
    // Fallback: any date pattern near "Date" or "Dt" (may be on next line)
    /\bDate[:\s]+.*?(\d{1,2}[-\/. ]\d{1,2}[-\/. ]\d{2,4})/i,
    /\bDt[.:\s]+.*?(\d{1,2}[-\/. ]\d{1,2}[-\/. ]\d{2,4})/i,
  );
  const invoiceDate = parseDate(invoiceDateStr);

  const dueDateStr = firstMatch(text,
    /Due\s*Date[\s.:]*(\d{1,2}[-\/. ][A-Za-z0-9]{1,3}[-\/. ]\d{2,4})/i,
    /Payment\s*Due[\s.:]*(\d{1,2}[-\/. ][A-Za-z0-9]{1,3}[-\/. ]\d{2,4})/i,
    /Due\s*By[\s.:]*(\d{1,2}[-\/. ][A-Za-z0-9]{1,3}[-\/. ]\d{2,4})/i,
  );
  const dueDate = parseDate(dueDateStr);

  return { invoiceNumber, invoiceDate, dueDate };
}

// ─── Party extraction ─────────────────────────────────────────────────────────

function extractParties(text) {
  const gstins = findAllGSTINs(text);
  let vendorGSTIN = gstins[0] ?? null;
  // OCR fallback: "GSTIN" label followed by any alphanumeric string
  if (!vendorGSTIN) {
    vendorGSTIN = firstMatch(text,
      /GSTIN\s*[:\-]?\s*([A-Z0-9]{10,20})/i,
      /GST\s*[:\-]?\s*([A-Z0-9]{10,20})/i,
      /GSTIN\s*UN\s*[:\-]?\s*([A-Z0-9]{10,20})/i,
    );
  }
  let buyerGSTIN  = gstins[1] ?? null;
  if (!buyerGSTIN) {
    // Second "GSTIN" appearance as buyer
    const matches = [...text.matchAll(/GSTIN\s*[:\-]?\s*([A-Z0-9]{10,20})/gi)];
    if (matches.length > 1) {
      buyerGSTIN = matches[1][1];
    }
  }

  // Try labelled vendor name first
  let vendorName = firstMatch(text,
    /(?:Sold\s*by|Seller|Vendor|Supplier|From|Manufactured\s*by|Issued\s*by|Company\s*Name|Business\s*Name)\s*[:\-]?\s*([A-Za-z0-9&.,()'\- ]{3,70})/i,
    /(?:Sold\s*by|Seller|Vendor|Supplier|From)\s*[:\-]?\s*\n\s*([A-Za-z0-9&.,()'\- ]{3,70})/i,
  );

  // Fallback 2: line after "TAX INVOICE" header
  if (!vendorName) {
    vendorName = firstMatch(text,
      /TAX\s+INVOICE\s*\n\s*['´`]?\s*([A-Z][A-Za-z0-9\s&.,()'\-]{3,70}?)\s*(?:Invoice\s+No|No\.?|Number|Dated|\n|$)/im,
      /TAX\s+INVOICE\s*\n\s*['´`]?\s*([A-Z][A-Za-z0-9\s&.,()'\-]{3,70})(?:\n|$)/i,
    );
  }

  // Fallback 1: line immediately BEFORE the first GSTIN
  if (!vendorName && vendorGSTIN) {
    const lines = text.split('\n');
    const gstinLineIdx = lines.findIndex(l => l.toUpperCase().includes(vendorGSTIN));
    if (gstinLineIdx > 0) {
      // Walk back up to 2 lines (immediate prior line is most reliable)
      for (let i = gstinLineIdx - 1; i >= Math.max(0, gstinLineIdx - 2); i--) {
        const candidate = lines[i].trim();
        if (candidate.length > 3 && !/^\d/.test(candidate) && !/GSTIN|PAN|CIN|phone|mob|email|pin|state|code|road|street|area|layout|office|temple|opp|PROP/i.test(candidate)) {
          vendorName = candidate;
          break;
        }
      }
    }
  }

  // Fallback 3: first all-caps business-sounding line in the first 15 lines
  if (!vendorName) {
    const lines = text.split('\n').slice(0, 15);
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.length < 8) continue;
      if (/TAX\s*INVOICE|GSTIN|PAN\s*No|CIN|phone|mob|email/i.test(trimmed)) continue;
      if (!/^[A-Z0-9][A-Z0-9\s&.,()'\-]{7,60}$/i.test(trimmed)) continue;
      if (/\d{6,}/.test(trimmed)) continue;
      vendorName = trimmed;
      break;
    }
  }

  // Buyer name — try label-based
  const buyerName = firstMatch(text,
    /(?:Bill\s*To|Billed\s*To|Buyer|Customer\s*Name|Client|Consignee|Sold\s*To)\s*[:\-]?\s*\n\s*([A-Za-z0-9&.,'\- ]{3,70})/i,
    /(?:Bill\s*To|Billed\s*To|Buyer|Customer\s*Name|Client|Consignee|Sold\s*To)\s*[:\-]\s*([A-Za-z0-9&.,'\- ]{3,70})/i,
    /(?:Ship\s*To)\s*[:\-]?\s*\n\s*([A-Za-z0-9&.,'\- ]{3,70})/i,
    /(?:Ship\s*To)\s*[:\-]\s*([A-Za-z0-9&.,'\- ]{3,70})/i,
    /Consignee\s*\([^)]+\)\s*[:\-]?\s*\n\s*([A-Za-z0-9&.,'\- ]{3,70})/i,
    /Buyer\s*\([^)]+\)\s*[:\-]?\s*\n\s*([A-Za-z0-9&.,'\- ]{3,70})/i,
  );

  // Fallback: line before buyer GSTIN
  let buyerNameFinal = buyerName;
  if (!buyerNameFinal && buyerGSTIN) {
    const lines = text.split('\n');
    const gstinLineIdx = lines.findIndex((l, i) => i > 0 && l.toUpperCase().includes(buyerGSTIN));
    if (gstinLineIdx > 0) {
      for (let i = gstinLineIdx - 1; i >= Math.max(0, gstinLineIdx - 4); i--) {
        const candidate = lines[i].trim();
        if (candidate.length > 3 && !/^\d/.test(candidate) && !/GSTIN|PAN|CIN|phone|mob|email|pin|state|code/i.test(candidate)) {
          buyerNameFinal = candidate;
          break;
        }
      }
    }
  }

  // Fallback: look for "BALAJI TRANSPORT" (common buyer across all invoices)
  if (!buyerNameFinal) {
    buyerNameFinal = firstMatch(text,
      /(?:Balaji\s*Transport|BALAJI\s*TRANSPORT)[A-Za-z0-9\s&.,()'\-]{0,40}/i,
    );
  }

  const vendorAddress = firstMatch(text,
    /(?:Address|Regd\.?\s*Office|Registered\s*Address|Corporate\s*Office)\s*[:\-\n]\s*([A-Za-z0-9\s,.\-\/]{10,150})/i,
  );

  const vendorPAN = firstMatch(text,
    /(?:Company'?s\s*)?PAN\s*(?:No\.?|Number|#)?[\s.:]*([A-Z]{5}\d{4}[A-Z]{1})/i,
    /PAN\s*[:\-]\s*([A-Z]{5}\d{4}[A-Z]{1})/i,
    /\b([A-Z]{5}\d{4}[A-Z]{1})\b/,
  );

  const buyerAddress = firstMatch(text,
    /(?:Bill\s*To|Ship\s*To|Buyer|Consignee)\s*[:\-]?\s*[A-Za-z0-9\s&.,()'\-]{3,70}\n([\s\S]{10,150})\n(?:GSTIN|State|Place|Pin)/i,
    /(?:Bill\s*To|Buyer|Consignee)\s*[:\-]?\s*[A-Za-z0-9\s&.,()'\-]{3,70}\n([\s\S]{10,200})(?:GSTIN|State|Place|Pin|$)/i,
  );

  return {
    vendorName: vendorName?.trim() ?? null,
    vendorAddress: vendorAddress?.trim() ?? null,
    vendorGSTIN,
    vendorPAN,
    buyerName: buyerNameFinal?.trim() ?? null,
    buyerAddress: buyerAddress?.trim() ?? null,
    buyerGSTIN,
  };
}

// ─── Totals extraction ────────────────────────────────────────────────────────

function extractTotals(text) {
  // Grand total — most important, try many patterns
  const grandTotal = parseAmount(firstMatch(text,
    /Grand\s*Total\s*(?:INR\s*)?[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /Grand\s*Total\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /Total\s*Amount\s*Payable\s*(?:INR\s*)?[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /Amount\s*Payable\s*(?:INR\s*)?[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /Net\s*(?:Amount|Payable|Total)\s*(?:INR\s*)?[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /Total\s*(?:Invoice\s*)?Value\s*(?:INR\s*)?[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /Total\s*Payable\s*(?:INR\s*)?[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /Total\s*Receivable\s*(?:INR\s*)?[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /Invoice\s*Total\s*(?:INR\s*)?[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    // "Total X Nos. AMOUNT" — skip quantity, capture actual total
    /Total\b.*?Nos\.?\s*([\d,]+\.\d{2})\b/i,
    // "Total" at line start (OCR often adds text after "Total")
    /^[|:\s]*Total\b.*?([\d,]+\.\d{2})\s*$/im,
    /^[|:\s]*Total\s+[₹Rs.]*\s*([\d,]+\.?\d*)\s*$/im,
    // "Total" mid-line with amount
    /Total\b[^0-9]*?([\d,]+\.\d{2})(?:\s|$)/i,
  ));

  const totalTaxable = parseAmount(firstMatch(text,
    /Total\s*Taxable\s*(?:Value|Amount)\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /Taxable\s*(?:Value|Amount)\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /Sub\s*Total\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
  ));

  const totalCGST = parseAmount(firstMatch(text,
    /Total\s*CGST\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /CGST\s*(?:Amount|Amt|Total)\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /Add\s*:\s*CGST\s*@[\d.]+%?\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /OUTPUT\s+CGST\s*@[\d.]+%\s*[\d.]+%\s*([\d,]+\.?\d*)/i,
    /CGST\s*@[\d.]+%\s*[\d.]+%\s*([\d,]+\.?\d*)/i,
    /OUTPUT\s+CGST\s*@[\d.]+%\s+([\d,]+\.?\d*)/i,
    /CGST\s+([\d,]+\.\d{2})\b/i,
  ));

  const totalSGST = parseAmount(firstMatch(text,
    /Total\s*SGST\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /SGST\s*(?:Amount|Amt|Total)\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /Add\s*:\s*SGST\s*@[\d.]+%?\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /OUTPUT\s+SGST\s*@[\d.]+%\s*[\d.]+%\s*([\d,]+\.?\d*)/i,
    /SGST\s*@[\d.]+%\s*[\d.]+%\s*([\d,]+\.?\d*)/i,
    /OUTPUT\s+SGST\s*@[\d.]+%\s+([\d,]+\.?\d*)/i,
    /SGST\s+([\d,]+\.\d{2})\b/i,
  ));

  const totalIGST = parseAmount(firstMatch(text,
    /Total\s*IGST\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /IGST\s*(?:Amount|Amt|Total)\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /Add\s*:\s*IGST\s*@[\d.]+%?\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
  ));

  const totalCess = parseAmount(firstMatch(text,
    /Total\s*Cess\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
    /Cess\s*(?:Amount|Amt|Total)\s*[₹Rs.]*\s*([\d,]+\.?\d*)/i,
  ));

  const roundOff = parseAmount(firstMatch(text,
    /Round\s*(?:Off|Up|Down)\s*[₹Rs.+\-]*\s*([\d,]+\.?\d*)/i,
    /Rounding\s*(?:Off|Adjustment)?\s*[₹Rs.+\-]*\s*([\d,]+\.?\d*)/i,
    /Rounded\s*Off?\s*[₹Rs.+\-]*\s*([\d,]+\.?\d*)/i,
    /Round\s*Off\s*\([-]?\)?\s*([\d,]+\.?\d*)/i,
    /Less\s+Round\s+Off\s*\(?(-?[0-9.]+)\)?/i,
  ));

  return { totalTaxable, totalCGST, totalSGST, totalIGST, totalCess, roundOff, grandTotal };
}

// ─── Line items table parser ──────────────────────────────────────────────────

const HEADER_PATTERNS = {
  slNo:          /^(?:Sl\.?\s*No\.?|S\.?\s*No\.?|Sr\.?\s*No\.?|#|No\.|SI\.?\s*No\.?)$/i,
  description:   /^(?:Description|Particulars|Item|Product|Goods|Services?|Name\s*of\s*(?:Item|Good|Service)|Desc)/i,
  hsnSac:        /^(?:HSN\s*\/?\s*SAC|HSN|SAC|HSN\s*Code|SAC\s*Code|Code|HSN\/?SAC)$/i,
  quantity:      /^(?:Qty\.?|Quantity|Nos?\.?|Units?|Qty)$/i,
  unit:          /^(?:UOM|Unit|U\/M|UoM)$/i,
  rateExclTax:   /^(?:Rate|Unit\s*Price|Price|Rate\s*Excl\.?\s*Tax|MRP|Rate\s*per)$/i,
  rateInclTax:   /^(?:Rate\s*Incl\.?\s*Tax|Incl\.?\s*Tax\s*Rate)$/i,
  taxableAmount: /^(?:Taxable\s*(?:Value|Amt\.?|Amount)|Basic\s*(?:Amount|Amt\.?)|Net\s*Amount|Assessable\s*Value)$/i,
  cgstRate:      /^CGST\s*%?$|^C\.?G\.?S\.?T\.?\s*%?$/i,
  cgstAmount:    /^CGST\s*(?:Amt\.?|Amount|Rs\.?)$|^C\.?G\.?S\.?T\.?\s*(?:Amt\.?|Amount)$|^CGST$/i,
  sgstRate:      /^SGST\s*%?$|^S\.?G\.?S\.?T\.?\s*%?$/i,
  sgstAmount:    /^SGST\s*(?:Amt\.?|Amount|Rs\.?)$|^S\.?G\.?S\.?T\.?\s*(?:Amt\.?|Amount)$|^SGST$/i,
  igstRate:      /^IGST\s*%?$|^I\.?G\.?S\.?T\.?\s*%?$/i,
  igstAmount:    /^IGST\s*(?:Amt\.?|Amount|Rs\.?)$|^I\.?G\.?S\.?T\.?\s*(?:Amt\.?|Amount)$|^IGST$/i,
  totalAmount:   /^(?:Total|Amount|Net\s*Amt\.?|Item\s*Total|Total\s*Amount|Value|Total\s*Price|After\s*Discount)$/i,
};

function detectColumnMap(cells) {
  const map = {};
  cells.forEach((cell, idx) => {
    const clean = cell.trim();
    if (!clean) return;
    for (const [key, pattern] of Object.entries(HEADER_PATTERNS)) {
      if (pattern.test(clean)) { map[key] = idx; break; }
    }
  });
  return map;
}

// Detect if the table uses pipe separators
function isPipeDelimited(line) {
  return (line.match(/\|/g) || []).length >= 3;
}

function splitRow(line, isPipe) {
  if (isPipe) return line.split('|').map(c => c.trim());
  // Split on 2+ spaces (preserving column alignment)
  return line.split(/  +/).map(c => c.trim());
}

function isDataRow(line) {
  // A data row has both text and a reasonable-looking amount
  const trimmed = line.trim();
  if (!trimmed || trimmed.length < 10) return false;
  // Must have at least some alphabetic content (description)
  if (!/[A-Za-z]{3,}/.test(trimmed)) return false;
  // Must have a number that looks like an amount (>= 100 or has decimal)
  if (!/\d{3,}|\.\d{2}/.test(trimmed)) return false;
  return true;
}

function parseLineItems(text) {
  const lines = text.split('\n');
  const items = [];

  let headerIdx = -1;
  let colMap    = {};
  let usePipe   = false;

  // Find the header row
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const pipe  = isPipeDelimited(line);
    const cells = splitRow(line, pipe);
    const candidate = detectColumnMap(cells);

    // Valid header must have description + at least one amount field
    const hasDesc   = candidate.description !== undefined;
    const hasAmount = candidate.totalAmount !== undefined || candidate.taxableAmount !== undefined;

    if (hasDesc && hasAmount) {
      headerIdx = i;
      colMap    = candidate;
      usePipe   = pipe;
      break;
    }
  }

  // ── Primary structured parser ────────────────────────────────────────────────
  if (headerIdx !== -1) {
    const STOP = /^(?:Total|Sub\s*Total|Grand|Amount\s*in\s*Words|CGST|SGST|IGST|HSN\s*Summary|Tax\s*Summary|E\s*&\s*O\.?E|Less|Round|Output|continued)/i;

    for (let i = headerIdx + 1; i < lines.length; i++) {
      const line = lines[i];
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (STOP.test(trimmed)) break;

      const cells = splitRow(line, usePipe);
      if (cells.length < 2) continue;

      const get = (key) => {
        if (colMap[key] === undefined) return null;
        return cells[colMap[key]]?.trim() || null;
      };

      const description = get('description');
      const totalAmount  = parseAmount(get('totalAmount'));

      if (!description && !totalAmount) continue;
      if (description && /^(?:Sr|Sl|S\.No|Description|Item)/i.test(description)) continue;

      items.push({
        slNo:          parseInt(get('slNo')) || (items.length + 1),
        description,
        hsnSac:        get('hsnSac'),
        quantity:      parseAmount(get('quantity')),
        unit:          get('unit'),
        rateExclTax:   parseAmount(get('rateExclTax')),
        rateInclTax:   parseAmount(get('rateInclTax')),
        taxableAmount: parseAmount(get('taxableAmount')),
        cgstRate:      parseAmount(get('cgstRate')),
        cgstAmount:    parseAmount(get('cgstAmount')),
        sgstRate:      parseAmount(get('sgstRate')),
        sgstAmount:    parseAmount(get('sgstAmount')),
        igstRate:      parseAmount(get('igstRate')),
        igstAmount:    parseAmount(get('igstAmount')),
        totalAmount,
      });
    }
  }

  // ── Fallback: OCR-garbled table (no clear header found) ─────────────────────
  // Try to find lines between a description-looking header and totals
  if (items.length === 0) {
    // Look for lines containing HSN codes (6-8 digit numbers) as anchors
    const hsnLines = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      // Lines with HSN codes + text + amounts are likely line items
      if (/\b\d{6,8}\b/.test(line) && /[A-Za-z]{3,}/.test(line) && /\d{3,}/.test(line)) {
        hsnLines.push({ idx: i, text: line });
      }
    }

    if (hsnLines.length > 0) {
      const startIdx = Math.max(0, hsnLines[0].idx - 2);
      let endIdx = lines.length;
      for (let i = hsnLines[hsnLines.length - 1].idx + 1; i < lines.length; i++) {
        if (/^(?:Total|Grand|Sub\s*Total|CGST|SGST|IGST|Amount\s*in\s*Words)/i.test(lines[i].trim())) {
          endIdx = i;
          break;
        }
      }

      for (let i = startIdx; i < endIdx; i++) {
        const line = lines[i].trim();
        if (!line || line.length < 15) continue;
        if (!isDataRow(line)) continue;
        if (/GSTIN|GST\/UIN|PAN\s*No|State\s*Name|Code\s*:|Contact|E-Mail|phone|mob/i.test(line)) continue;
        if (/^(?:Sr|Sl|S\.No|Description|Item|Total|Grand|CGST|SGST|IGST|Less|Round|Output)/i.test(line)) continue;

        // Extract HSN/SAC if present
        const hsnMatch = line.match(/\b(\d{6,8})\b/);
        // Extract the last amount (likely totalAmount)
        const amounts = [...line.matchAll(/([\d,]+\.\d{2})/g)];
        const totalAmount = amounts.length > 0 ? parseAmount(amounts[amounts.length - 1][1]) : null;
        // Extract first number as quantity
        const qtyMatch = line.match(/\b([\d.]+)\s*(?:Nos|Pcs|Kg|Ltr|Mtr|Unit)/i);
        const qty = qtyMatch ? parseAmount(qtyMatch[1]) : null;

        // Clean up description: remove leading slNo, HSN codes, and trim prices
        const firstAmtPos = line.search(/\b[\d,]+\.\d{2}\b/);
        let desc = firstAmtPos > 0
          ? line.substring(0, firstAmtPos).replace(/[|]\s*$/, '').trim()
          : line.replace(/\b[\d,]+(?:\.\d{2})?\b/g, '').replace(/\s+/g, ' ').trim();

        // Strip leading serial number (e.g. "1 " or "1. " or "1) ")
        desc = desc.replace(/^\d+[.)\s]+/, '');
        // Strip HSN code from end of description
        if (hsnMatch) {
          desc = desc.replace(new RegExp('\\s*' + hsnMatch[1] + '\\s*$'), '');
        }
        // Strip trailing prices/numbers
        desc = desc.replace(/\s+\d+[.,]\d+\s*$/, '');
        desc = desc.replace(/\s+/g, ' ').trim();

        if (desc && desc.length > 3) {
          items.push({
            slNo: items.length + 1,
            description: desc,
            hsnSac: hsnMatch ? hsnMatch[1] : null,
            quantity: qty,
            unit: null,
            rateExclTax: null,
            rateInclTax: null,
            taxableAmount: null,
            cgstRate: null,
            cgstAmount: null,
            sgstRate: null,
            sgstAmount: null,
            igstRate: null,
            igstAmount: null,
            totalAmount,
          });
        }
      }
    }
  }

  return items;
}

// ─── Confidence scoring ───────────────────────────────────────────────────────

function scoreConfidence(header, parties, totals, lineItems) {
  let score = 0, max = 0;

  const check = (val, weight) => { max += weight; if (val != null) score += weight; };

  check(header.invoiceNumber, 2);
  check(header.invoiceDate, 2);
  check(parties.vendorGSTIN, 2);
  check(parties.vendorName, 1);
  check(totals.grandTotal, 3);
  check(totals.totalTaxable, 1);
  check(lineItems.length > 0 ? true : null, 2);

  return score / max;
}

// ─── Main export ──────────────────────────────────────────────────────────────

export function parseInvoiceWithRegex(rawText) {
  const text = normalise(rawText);

  const header    = extractHeader(text);
  const parties   = extractParties(text);
  const totals    = extractTotals(text);
  const lineItems = parseLineItems(text);

  const confidence = scoreConfidence(header, parties, totals, lineItems);

  return {
    success: confidence >= 0.20,
    confidence,
    data: { ...header, ...parties, ...totals, lineItems },
  };
}