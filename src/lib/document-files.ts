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

export function documentMime(fileName: string, _browserType?: string): string {
  // Never trust uploader-supplied content type: derive from extension only.
  void _browserType;
  return MIME_BY_EXT[documentExtension(fileName)] || 'application/octet-stream';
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

// RFC 5987 Content-Disposition for downloads. Supabase's signed-URL
// `download` option percent-encodes non-ASCII names into the header
// literally, so Arabic files landed in Downloads as "%D9%85%D9%82...".
// Serving the file through the app lets us send a proper
// filename*=UTF-8''<encoded> (single-encoded) plus an ASCII fallback,
// preserving the original Arabic name and extension.
export function decodeMaybeEncodedFileName(fileName: string): string {
  let name = fileName.trim();
  // Undo one or two rounds of percent-encoding if a stored name was
  // already encoded (e.g. "%D9%85%D9%82%D8%A7...xlsx").
  for (let i = 0; i < 2 && /%[0-9A-Fa-f]{2}/.test(name); i++) {
    try {
      const decoded = decodeURIComponent(name);
      if (decoded === name) break;
      name = decoded;
    } catch { break; }
  }
  // Strip path separators / header-breaking characters.
  return name.replace(/[\\/\r\n"\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g, '-').trim() || 'file';
}

export function contentDispositionAttachment(fileName: string): string {
  const name = decodeMaybeEncodedFileName(fileName);
  const ext = documentExtension(name);
  const asciiBase = name.replace(/\.[A-Za-z0-9]+$/, '')
    .replace(/[^\x20-\x7E]+/g, '').replace(/\s+/g, ' ').trim() || 'document';
  const ascii = ext ? `${asciiBase}.${ext}` : asciiBase;
  const encoded = encodeURIComponent(name)
    .replace(/['()*]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
