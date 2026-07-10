import { useState, useCallback } from 'react'
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query'
import { useDropzone } from 'react-dropzone'
import { listStatements, uploadStatement, deleteStatement, listBatches } from '../services/api'
import { Badge, Spinner, Empty, fmtDate } from '../components/ui/index'
import { useToast } from '../components/ui/Toast'

function fmt(bytes) {
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(0) + ' KB'
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
}

export default function StatementsPage() {
  const toast = useToast()
  const qc = useQueryClient()
  const [file, setFile] = useState(null)
  const [batchId, setBatchId] = useState('')
  const [uploading, setUploading] = useState(false)

  // listStatements already returns array directly
  const { data: statements = [], isLoading } = useQuery({
    queryKey: ['statements'],
    queryFn: listStatements,
  })

  // Invoice batches the statement can be auto-reconciled against
  const { data: batches = [] } = useQuery({
    queryKey: ['batches'],
    queryFn: listBatches,
  })

  const onDrop = useCallback((accepted, rejected) => {
    if (rejected.length) toast(`${rejected.length} file(s) not accepted`, 'error')
    if (accepted.length) setFile(accepted[0])
  }, [toast])

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'application/pdf': ['.pdf'], 'image/jpeg': ['.jpg'], 'image/png': ['.png'] },
    maxFiles: 1,
    maxSize: 20 * 1024 * 1024,
  })

  const handleUpload = async () => {
    if (!file) return
    setUploading(true)
    try {
      await uploadStatement(file, batchId || undefined)
      toast('Statement uploaded and processing…', 'success')
      setFile(null)
      qc.invalidateQueries({ queryKey: ['statements'] })
    } catch (e) {
      toast(e?.message || 'Upload failed', 'error')
    } finally {
      setUploading(false)
    }
  }

  const deleteMut = useMutation({
    mutationFn: deleteStatement,
    onSuccess: () => { toast('Deleted', 'info'); qc.invalidateQueries({ queryKey: ['statements'] }) },
    onError: (e) => toast(e?.message || 'Delete failed', 'error'),
  })

  return (
    <>
      <div className="top-bar">
        <div>
          <div className="top-bar-title">Statements</div>
          <div className="top-bar-sub">Bank or ledger account statements for cross-validation</div>
        </div>
      </div>

      <div className="page-body">
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 20 }}>
          <div className="card">
            <div className="section-header" style={{ marginBottom: 12 }}>
              <div className="section-title">Upload Statement</div>
            </div>
            <div {...getRootProps()} className={`dropzone ${isDragActive ? 'active' : ''}`} style={{ padding: '24px 16px' }}>
              <input {...getInputProps()} />
              <div className="dropzone-icon">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                  <rect x="2" y="3" width="20" height="14" rx="2"/><line x1="8" y1="21" x2="16" y2="21"/><line x1="12" y1="17" x2="12" y2="21"/>
                </svg>
              </div>
              <div className="dropzone-title">Drop statement here</div>
              <div className="dropzone-sub">Bank statement or ledger PDF</div>
            </div>

            <div className="form-group" style={{ marginTop: 12, marginBottom: 0 }}>
              <label className="form-label">Reconcile against invoice batch (optional)</label>
              <select
                className="form-input"
                value={batchId}
                onChange={e => setBatchId(e.target.value)}
              >
                <option value="">None — reconcile manually later</option>
                {batches.map(b => (
                  <option key={b.batchId} value={b.batchId}>
                    {b.fileName
                      ? `${b.fileName.replace(/\.[^/.]+$/, '')} (${b.invoiceCount} invoice${b.invoiceCount !== 1 ? 's' : ''})`
                      : `${b.batchId.slice(0, 8)}… (${b.invoiceCount} invoices)`}
                  </option>
                ))}
              </select>
              <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 4 }}>
                If selected, validation runs automatically once the statement finishes processing.
              </div>
            </div>

            {file && (
              <div style={{ marginTop: 10 }}>
                <div className="file-chip">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2">
                    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>
                  </svg>
                  <span className="file-chip-name">{file.name}</span>
                  <span className="file-chip-size">{fmt(file.size)}</span>
                  {!uploading && (
                    <span className="file-chip-remove" onClick={() => setFile(null)}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>
                    </span>
                  )}
                </div>
                <button className="btn btn-primary" style={{ marginTop: 10, width: '100%' }} onClick={handleUpload} disabled={uploading}>
                  {uploading ? <><Spinner /> Uploading…</> : 'Upload Statement'}
                </button>
              </div>
            )}
          </div>

          <div className="card" style={{ background: 'var(--bg-3)' }}>
            <div className="section-title" style={{ marginBottom: 10 }}>Supported formats</div>
            {[
              ['Bank Statement', 'Date, Narration, Debit, Credit, Balance columns. Supports multi-bank formats.'],
              ['Ledger Account', 'Vendor-wise ledger with invoice references, GSTIN, narration entries.'],
            ].map(([t, d]) => (
              <div key={t} style={{ marginBottom: 12, paddingBottom: 12, borderBottom: '1px solid var(--border)' }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-2)', marginBottom: 3 }}>{t}</div>
                <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{d}</div>
              </div>
            ))}
            <div style={{ fontSize: 11, color: 'var(--text-3)', marginTop: 4 }}>
              Auto-detection picks the correct parser based on column headers.
            </div>
          </div>
        </div>

        <div className="card" style={{ padding: 0 }}>
          <div className="section-header" style={{ padding: '16px 20px 12px' }}>
            <div className="section-title">Uploaded Statements</div>
            <div style={{ fontSize: 12, color: 'var(--text-3)' }}>{statements.length} total</div>
          </div>
          {isLoading ? (
            <div style={{ padding: 40, display: 'flex', justifyContent: 'center' }}><Spinner /></div>
          ) : statements.length === 0 ? (
            <Empty title="No statements yet" sub="Upload a bank or ledger statement to validate invoices" />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr>
                    <th>File</th>
                    <th>Type</th>
                    <th>Transactions</th>
                    <th>Status</th>
                    <th>Uploaded</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {statements.map(s => (
                    <tr key={s.id} style={{ cursor: 'default' }}>
                      <td className="primary">{s.fileName}</td>
                      <td><Badge status={s.statementType} /></td>
                      <td>{s._count?.transactions ?? s.transactions?.length ?? '—'}</td>
                      <td><Badge status={s.status} /></td>
                      <td>{fmtDate(s.createdAt)}</td>
                      <td style={{ textAlign: 'right' }}>
                        <button
                          className="btn btn-danger btn-sm"
                          onClick={() => { if (confirm('Delete this statement?')) deleteMut.mutate(s.id) }}
                        >Delete</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </>
  )
}
