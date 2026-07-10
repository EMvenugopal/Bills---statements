import { useState, useCallback } from 'react'
import { useDropzone } from 'react-dropzone'
import { useNavigate } from 'react-router-dom'
import { uploadInvoices, getBatchStatus } from '../services/api'
import { Spinner } from '../components/ui/index'
import { useToast } from '../components/ui/Toast'

const ALLOWED = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp']

function fmt(bytes) {
  if (bytes < 1024) return bytes + ' B'
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB'
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB'
}

export default function UploadPage() {
  const nav = useNavigate()
  const toast = useToast()
  const [files, setFiles] = useState([])
  const [uploading, setUploading] = useState(false)
  const [progress, setProgress] = useState(null) // { done, total }
  const [batchId, setBatchId] = useState(null)

  const onDrop = useCallback((accepted, rejected) => {
    if (rejected.length) toast(`${rejected.length} file(s) not accepted`, 'error')
    setFiles(prev => {
      const existing = prev.map(f => f.name)
      const newFiles = accepted.filter(f => !existing.includes(f.name))
      return [...prev, ...newFiles]
    })
  }, [toast])

  const { getRootProps, getInputProps, isDragActive } = useDropzone({
    onDrop,
    accept: { 'application/pdf': ['.pdf'], 'image/jpeg': ['.jpg', '.jpeg'], 'image/png': ['.png'], 'image/webp': ['.webp'] },
    maxSize: 20 * 1024 * 1024,
  })

  const remove = (name) => setFiles(f => f.filter(x => x.name !== name))

  const handleUpload = async () => {
    if (!files.length) return
    setUploading(true)
    setProgress({ done: 0, total: files.length })
    try {
      const res = await uploadInvoices(files)
      const bId = res.batchId || res.batch?.id
      setBatchId(bId)
      let done = false
      let timedOut = false
      let attempts = 0
      while (!done && attempts < 40) {
        await new Promise(r => setTimeout(r, 1500))
        const status = await getBatchStatus(bId)
        const uploads = status.uploads || []
        const finished = uploads.filter(u => u.status !== 'PROCESSING').length
        setProgress({ done: finished, total: uploads.length })
        if (finished === uploads.length) done = true
        attempts++
      }
      timedOut = !done
      if (timedOut) {
        toast('Processing is taking longer than expected — check the invoices page', 'info')
        setTimeout(() => nav('/invoices'), 800)
      } else {
        const final = await getBatchStatus(bId)
        const uploads = final.uploads || []
        const failed = uploads.filter(u => u.status === 'FAILED').length
        const succeeded = uploads.filter(u => u.status === 'DONE').length
        if (succeeded > 0) {
          toast(`${succeeded} invoice(s) processed${failed > 0 ? `, ${failed} failed` : ''}`, failed === 0 ? 'success' : 'info')
        } else {
          toast(`${failed} invoice(s) failed to process`, 'error')
        }
        setTimeout(() => nav('/invoices'), 800)
      }
    } catch (e) {
      toast(e?.message || 'Upload failed', 'error')
    } finally {
      setUploading(false)
    }
  }

  return (
    <>
      <div className="top-bar">
        <div>
          <div className="top-bar-title">Upload Invoices</div>
          <div className="top-bar-sub">PDF, JPEG, PNG or WebP — up to 20MB each</div>
        </div>
      </div>

      <div className="page-body" style={{ maxWidth: 640 }}>
        <div className="card">
          <div
            {...getRootProps()}
            className={`dropzone ${isDragActive ? 'active' : ''}`}
          >
            <input {...getInputProps()} />
            <div className="dropzone-icon">
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/>
                <polyline points="17 8 12 3 7 8"/>
                <line x1="12" y1="3" x2="12" y2="15"/>
              </svg>
            </div>
            {isDragActive ? (
              <div className="dropzone-title">Drop files here</div>
            ) : (
              <>
                <div className="dropzone-title">Drag & drop invoices</div>
                <div className="dropzone-sub">or click to browse — PDF, JPEG, PNG, WebP</div>
              </>
            )}
          </div>

          {files.length > 0 && (
            <>
              <div className="file-list">
                {files.map(f => (
                  <div key={f.name} className="file-chip">
                    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="var(--accent)" strokeWidth="2">
                      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/>
                      <polyline points="14 2 14 8 20 8"/>
                    </svg>
                    <span className="file-chip-name">{f.name}</span>
                    <span className="file-chip-size">{fmt(f.size)}</span>
                    {!uploading && (
                      <span className="file-chip-remove" onClick={() => remove(f.name)}>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
                          <line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/>
                        </svg>
                      </span>
                    )}
                  </div>
                ))}
              </div>

              {uploading && progress && (
                <div style={{ marginTop: 16 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-3)', marginBottom: 6 }}>
                    <span>Processing…</span>
                    <span>{progress.done}/{progress.total}</span>
                  </div>
                  <div className="progress-bar">
                    <div className="progress-fill" style={{ width: `${(progress.done / progress.total) * 100}%` }} />
                  </div>
                </div>
              )}

              <div style={{ marginTop: 16, display: 'flex', gap: 8 }}>
                <button
                  className="btn btn-primary"
                  onClick={handleUpload}
                  disabled={uploading}
                  style={{ flex: 1 }}
                >
                  {uploading ? <><Spinner /> Processing…</> : `Upload ${files.length} file${files.length > 1 ? 's' : ''}`}
                </button>
                {!uploading && (
                  <button className="btn btn-ghost" onClick={() => setFiles([])}>Clear</button>
                )}
              </div>
            </>
          )}
        </div>

        <div style={{ marginTop: 20, padding: '14px 16px', background: 'var(--bg-2)', border: '1px solid var(--border)', borderRadius: 'var(--radius-lg)' }}>
          <div style={{ fontSize: 12, fontWeight: 500, color: 'var(--text-2)', marginBottom: 8 }}>How extraction works</div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {[
              ['1', 'Offline OCR + regex', 'Tesseract OCR for scans, rule-based GST parser — fully on-device'],
              ['2', 'Required-field check', 'Flags invoices where number/date/vendor/GSTIN/total are missing'],
              ['3', 'Invoice-number match', 'Auto-reconciles against bank statements by invoice number + amount/date'],
            ].map(([n, title, desc]) => (
              <div key={n} style={{ display: 'flex', gap: 10, fontSize: 12 }}>
                <span style={{ width: 18, height: 18, borderRadius: '50%', background: 'var(--bg-4)', border: '1px solid var(--border-2)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 10, fontWeight: 600, color: 'var(--accent)', flexShrink: 0 }}>{n}</span>
                <div><span style={{ fontWeight: 500, color: 'var(--text-2)' }}>{title}</span> <span style={{ color: 'var(--text-3)' }}>— {desc}</span></div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </>
  )
}
