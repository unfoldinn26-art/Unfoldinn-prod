'use client';

import { useState } from 'react';
import { UploadCloud, FileText, Image as ImageIcon, Copy, Check, PlusCircle } from 'lucide-react';
import { uploadAdminMedia } from '../../lib/adminApi';

const MAX_FILE_BYTES = 2.8 * 1024 * 1024; // 2.8 MB binary -> <4.5 MB base64 JSON

export default function AdminMediaUploader({ onInsert }) {
  const [dragging, setDragging] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState('');
  const [uploaded, setUploaded] = useState(null);
  const [copied, setCopied] = useState(false);

  const handleFile = (file) => {
    if (!file) return;
    setError('');
    setCopied(false);

    const allowed = ['application/pdf', 'image/jpeg', 'image/jpg', 'image/png', 'image/webp'];
    if (!allowed.includes(file.type)) {
      setError('Unsupported file. Please upload a PDF, JPG, PNG, or WebP.');
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setError('File is too large. Maximum allowed size is 2.8 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      setUploading(true);
      try {
        const cleanPrefix = file.name.replace(/\.[^.]+$/, '').slice(0, 35) || 'guide';
        const res = await uploadAdminMedia({
          dataUri: String(reader.result || ''),
          folder: file.type === 'application/pdf' ? 'worksheets' : 'resources',
          prefix: cleanPrefix,
          visibility: 'PUBLIC'
        });
        setUploaded({
          ...res.data,
          originalName: file.name,
          isPdf: file.type === 'application/pdf'
        });
      } catch (err) {
        setError(err.message || 'Upload to Cloudflare R2 failed.');
      } finally {
        setUploading(false);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleInsertMarkdown = () => {
    if (!uploaded?.url || !onInsert) return;
    const label = uploaded.originalName.replace(/\.[^.]+$/, '') || 'Guide';
    const snippet = uploaded.isPdf
      ? `[Download ${label} (PDF)](${uploaded.url})`
      : `![${label}](${uploaded.url})`;
    onInsert(snippet);
  };

  return (
    <div className="rounded-xl border border-dashed border-gray-300 bg-gray-50/70 p-4 space-y-3">
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const file = e.dataTransfer.files?.[0];
          if (file) handleFile(file);
        }}
        className={`flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg p-3 transition-colors ${
          dragging ? 'bg-amber-50 border border-amber-300' : 'bg-white border border-gray-200'
        }`}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-[#2E2A45]/10 text-[#2E2A45] flex items-center justify-center shrink-0">
            <UploadCloud size={18} />
          </div>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-gray-800">
              Attach PDF Guide, Worksheet, or Image (Cloudflare R2 CDN)
            </p>
            <p className="text-[11px] text-gray-500">
              Drag &amp; drop or choose a PDF / WebP / PNG / JPG (max 2.8 MB).
            </p>
          </div>
        </div>

        <label className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2E2A45] text-white text-xs font-semibold cursor-pointer hover:opacity-90 shrink-0">
          <span>{uploading ? 'Uploading...' : 'Choose File'}</span>
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            disabled={uploading}
            onChange={(e) => {
              handleFile(e.target.files?.[0]);
              e.target.value = '';
            }}
            className="sr-only"
          />
        </label>
      </div>

      {error && (
        <p role="alert" className="text-xs font-medium text-red-600">{error}</p>
      )}

      {uploaded && !uploaded.url && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2 text-xs text-emerald-800">
          File <strong>{uploaded.originalName}</strong> stored privately in R2
          {uploaded.objectKey ? (
            <> (<span className="font-mono">{uploaded.objectKey}</span>)</>
          ) : null}
          . No public CDN URL was issued.
        </div>
      )}

      {uploaded?.url && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 bg-white border border-green-200 rounded-lg px-3 py-2">
          <div className="flex items-center gap-2 min-w-0 text-xs text-gray-700">
            {uploaded.isPdf ? (
              <FileText size={15} className="text-amber-600 shrink-0" />
            ) : (
              <ImageIcon size={15} className="text-green-700 shrink-0" />
            )}
            <span className="font-mono truncate">{uploaded.url}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                navigator.clipboard?.writeText(uploaded.url);
                setCopied(true);
                setTimeout(() => setCopied(false), 1500);
              }}
              className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-gray-200 text-[11px] font-semibold text-gray-700 hover:bg-gray-50"
            >
              {copied ? <Check size={12} /> : <Copy size={12} />}
              <span>{copied ? 'Copied' : 'Copy URL'}</span>
            </button>
            {onInsert && (
              <button
                type="button"
                onClick={handleInsertMarkdown}
                className="inline-flex items-center gap-1 px-2.5 py-1 rounded bg-amber-500 text-white text-[11px] font-semibold hover:bg-amber-600"
              >
                <PlusCircle size={12} />
                <span>Insert in Content</span>
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
