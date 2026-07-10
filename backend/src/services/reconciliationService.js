import prisma                            from '../db/prismaClient.js';
import { validateInvoiceAgainstStatement } from './validationService.js';
import { logger }                         from '../utils/logger.js';

/**
 * Reconcile every invoice in a batch against a (processed) statement.
 * Pure DB + matching logic — shared by the manual Validate page and the
 * automatic trigger that fires when a statement finishes processing.
 *
 * @returns { summary, results }
 */
export async function runBatchValidation(batchId, statementId) {
  const uploads = await prisma.invoiceUpload.findMany({
    where:   { batchId },
    include: { invoice: { include: { lineItems: true } } },
  });

  const invoices = uploads.map(u => u.invoice).filter(Boolean);
  if (!invoices.length) throw new Error('No processed invoices found in this batch');

  const statement = await prisma.statementUpload.findUnique({
    where:   { id: statementId },
    include: { transactions: true },
  });
  if (!statement)              throw new Error('Statement not found');
  if (statement.status !== 'DONE') throw new Error('Statement is still processing');

  const results = [];

  for (const invoice of invoices) {
    const validationData = validateInvoiceAgainstStatement(invoice, statement.transactions);

    await prisma.validationResult.upsert({
      where:  { invoiceId: invoice.id },
      update: validationData,
      create: validationData,
    });

    // Update invoice status based on outcome
    const invoiceStatus = validationData.overallStatus === 'PASSED'   ? 'VALIDATED'
                        : validationData.overallStatus === 'MISMATCH' ? 'MISMATCH'
                        : 'MISMATCH';   // PARTIAL also goes to MISMATCH for review

    await prisma.invoice.update({
      where: { id: invoice.id },
      data:  { invoiceStatus },
    });

    results.push({ invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber, ...validationData });
    logger.info(`Validated invoice ${invoice.invoiceNumber}: ${validationData.overallStatus}`);
  }

  const summary = {
    total:    results.length,
    passed:   results.filter(r => r.overallStatus === 'PASSED').length,
    partial:  results.filter(r => r.overallStatus === 'PARTIAL').length,
    mismatch: results.filter(r => r.overallStatus === 'MISMATCH').length,
  };

  return { summary, results };
}
