import { extractText } from './pdfService.js';
import { logger }      from '../utils/logger.js';

// ─── Helpers ──────────────────────────────────────────────────────────────────

function parseAmount(str) {
  if (!str) return null;
  const n = parseFloat(str.replace(/[₹Rs,\s]/gi, ''));
  return isNaN(n) ? null : n;
}

function parseDate(str) {
  if (!str) return null;
  const dmy = str.match(/(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/);
  if (dmy) {
    const y = dmy[3].length === 2 ? '20' + dmy[3] : dmy[3];
    return new Date(`${y}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`);
  }
  const dMonY = str.match(/(\d{1,2})[-\s]([A-Za-z]{3})[-\s](\d{2,4})/);
  if (dMonY) return new Date(`${dMonY[1]} ${dMonY[2]} ${dMonY[3]}`);
  return null;
}

// ─── Bank Statement Parser ────────────────────────────────────────────────────
//
// Expected column layout (standard bank statement):
//   Date | Narration / Description | Ref/Chq No | Debit | Credit | Balance
//
// OR:
//   Date | Value Date | Description | Debit | Credit | Balance

function parseBankStatement(text) {
  const lines       = text.split('\n');
  const transactions = [];

  // Detect header row
  const HEADER_RE   = /date.*(?:narration|description|particulars).*(?:debit|withdrawal).*(?:credit|deposit)/i;
  let headerIdx     = lines.findIndex(l => HEADER_RE.test(l));
  if (headerIdx === -1) headerIdx = 0;   // assume data starts from top

  // Date-starting line pattern (bank statements begin each row with a date)
  const DATE_START  = /^\s*\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/;

  for (let i = headerIdx + 1; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    if (!DATE_START.test(line)) continue;

    const cells = line.split(/\s{2,}|\t/);

    // Try to locate debit/credit columns by scanning for amount patterns
    const amounts = cells.map(c => parseAmount(c));
    const amtIdxs = amounts.map((v, i) => (v !== null ? i : -1)).filter(i => i !== -1);

    // Heuristic: last amount = balance, second-to-last = credit or debit
    const balance  = amtIdxs.length >= 1 ? amounts[amtIdxs[amtIdxs.length - 1]] : null;
    const amount2  = amtIdxs.length >= 2 ? amounts[amtIdxs[amtIdxs.length - 2]] : null;
    const amount3  = amtIdxs.length >= 3 ? amounts[amtIdxs[amtIdxs.length - 3]] : null;

    // Use column labels (if header was detected) to assign debit/credit properly.
    // Fallback heuristic: if two amounts before balance, 3rd-last = debit, 2nd-last = credit.
    const debit    = amount3;
    const credit   = amount2;

    // Narration is everything between date and first amount column
    const firstAmtIdx = amtIdxs[0] ?? cells.length;
    const narration   = cells.slice(1, firstAmtIdx).join(' ').trim();

    // Extract invoice reference and UTR/ref number from narration
    const refMatch  = narration.match(/(?:REF|UTR|CHQ|NEFT|IMPS|UPI)[:\s/]*([A-Z0-9]+)/i);
    const invMatch  = narration.match(/(?:INV|INVOICE|BILL)[:\s/#]*([A-Z0-9\-\/]+)/i);

    // Bank narrations often embed the vendor GSTIN inline — capture it so it can
    // be used as a reconciliation signal even though there's no structured column.
    const gstinMatch = narration.match(/\b(\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d])\b/);
    const vendorGSTIN = gstinMatch?.[1] ?? null;

    transactions.push({
      transactionDate: parseDate(cells[0]),
      valueDate:       cells.length > 2 ? parseDate(cells[1]) : null,
      narration,
      referenceNo:     refMatch?.[1] ?? null,
      invoiceRef:      invMatch?.[1] ?? null,
      debit,
      credit,
      balance,
      vendorName:      null,   // bank statements rarely have vendor name
      vendorGSTIN,
    });
  }

  return transactions;
}

// ─── Ledger / Account Statement Parser ───────────────────────────────────────
//
// Ledger statements typically have:
//   Date | Particulars (vendor + invoice ref) | Vch Type | Debit | Credit | Balance
// OR tally-exported format with GSTIN in the description block

const GSTIN_RE = /\b(\d{2}[A-Z]{5}\d{4}[A-Z]{1}[A-Z\d]{1}Z[A-Z\d]{1})\b/g;

function parseLedgerStatement(text) {
  const lines        = text.split('\n');
  const transactions = [];

  const DATE_START   = /^\s*\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}/;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || !DATE_START.test(line)) continue;

    const cells    = line.split(/\s{2,}|\t/);
    const amounts  = cells.map(c => parseAmount(c));
    const amtIdxs  = amounts.map((v, i) => (v !== null ? i : -1)).filter(i => i !== -1);

    const balance  = amtIdxs.length >= 1 ? amounts[amtIdxs[amtIdxs.length - 1]] : null;
    const debit    = amtIdxs.length >= 3 ? amounts[amtIdxs[amtIdxs.length - 3]] : null;
    const credit   = amtIdxs.length >= 2 ? amounts[amtIdxs[amtIdxs.length - 2]] : null;

    const firstAmtIdx = amtIdxs[0] ?? cells.length;
    const particulars = cells.slice(1, firstAmtIdx).join(' ').trim();

    // In ledger, the particulars field often contains "Vendor Name / Invoice No."
    const slashParts  = particulars.split('/');
    const vendorName  = slashParts[0]?.trim() ?? null;
    const invoiceRef  = slashParts[1]?.trim() ?? null;

    // Look for GSTIN in this line or the next continuation line
    const searchBlock = [line, lines[i + 1] ?? ''].join(' ');
    const gstinMatch  = [...searchBlock.matchAll(GSTIN_RE)];
    const vendorGSTIN = gstinMatch[0]?.[1] ?? null;

    transactions.push({
      transactionDate: parseDate(cells[0]),
      valueDate:       null,
      narration:       particulars,
      referenceNo:     null,
      invoiceRef,
      debit,
      credit,
      balance,
      vendorName,
      vendorGSTIN,
    });
  }

  return transactions;
}

// ─── Auto-detect statement type ───────────────────────────────────────────────

function detectStatementType(text) {
  const lower = text.toLowerCase();
  // Bank statements contain these keywords
  const bankScore   = (lower.match(/\b(utr|neft|imps|upi|chq|ifsc|bank\s*statement)\b/g) || []).length;
  // Ledger statements contain these
  const ledgerScore = (lower.match(/\b(ledger|voucher|vch|tally|dr|cr|opening\s*balance)\b/g) || []).length;
  return bankScore >= ledgerScore ? 'BANK' : 'LEDGER';
}

// ─── Main export ──────────────────────────────────────────────────────────────

/**
 * Extract transactions from a bank or ledger statement PDF/image.
 * @returns { statementType, transactions }
 */
export async function extractStatement(filePath) {
  const { text } = await extractText(filePath);
  logger.info(`Statement text extracted: ${text.length} chars`);

  const statementType  = detectStatementType(text);
  logger.info(`Detected statement type: ${statementType}`);

  const transactions   = statementType === 'BANK'
    ? parseBankStatement(text)
    : parseLedgerStatement(text);

  logger.info(`Parsed ${transactions.length} transactions from ${statementType} statement`);

  return { statementType, transactions };
}
