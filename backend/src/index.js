import 'express-async-errors';
import path from 'path';
import express from 'express';
import cors from 'cors';
import dotenv from 'dotenv';
import { logger } from './utils/logger.js';
import { errorHandler } from './middleware/errorHandler.js';
import { requestLogger } from './middleware/requestLogger.js';
import invoiceRoutes from './routes/invoiceRoutes.js';
import statementRoutes from './routes/statementRoutes.js';
import validationRoutes from './routes/validationRoutes.js';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 4000;

// ─── Core Middleware ──────────────────────────────────────────────────────────
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));
app.use(requestLogger);

// ─── Serve uploaded files ─────────────────────────────────────────────────────
app.use('/uploads', express.static(path.resolve('uploads')));

// ─── Routes ───────────────────────────────────────────────────────────────────
app.use('/api/invoices', invoiceRoutes);
app.use('/api/statements', statementRoutes);
app.use('/api/validation', validationRoutes);

// ─── Health check ─────────────────────────────────────────────────────────────
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// ─── Global error handler ─────────────────────────────────────────────────────
app.use(errorHandler);

app.listen(PORT, () => {
  logger.info(`Invoice backend running on port ${PORT}`);
});

export default app;
