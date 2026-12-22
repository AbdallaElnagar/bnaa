// Shared document-upload rules (client + server). Mirrors migration
// 20261221000009: private 'documents' bucket, 20 MB limit, path
// {organization_id}/{uuid}-{filename}, extension allow-list in storage RLS.
export const DOCUMENTS_BUCKET = 'documents';
export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024; // 20 MB
export const DOCUMENT_EXTENSIONS = ['pdf', 'docx', 'xlsx', 'jpg', 'jpeg', 'png', 'dwg'] as const;
export const DOCUMENT_ACCEPT = '.pdf,.docx,.xlsx,.jpg,.jpeg,.png,.dwg';

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  dwg: 'image/vnd.dwg',
};

export function documentExtension(fileName: string): string {
  const m = /\.([A-Za-z0-9]+)$/.exec(fileName.trim());
  return m ? m[1].toLowerCase() : '';
}

export function isAllowedDocument(fileName: string): boolean {
  return (DOCUMENT_EXTENSIONS as readonly string[]).includes(documentExtension(fileName));
}

export function documentMime(fileName: string, browserType?: string): string {
  return browserType || MIME_BY_EXT[documentExtension(fileName)] || 'application/octet-stream';
}

// Storage-safe file name: keep the extension, flatten everything else.
export function safeDocumentFileName(fileName: string): string {
  const ext = documentExtension(fileName);
  const base = fileName.replace(/\.[A-Za-z0-9]+$/, '')
    .replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'file';
  return ext ? `${base}.${ext}` : base;
}

export function formatFileSize(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(Number(bytes))) return '';
  const n = Number(bytes);
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}
