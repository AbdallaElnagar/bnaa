import { NextResponse } from 'next/server';
import { orgData } from '@/lib/data';
import { DOCUMENTS_BUCKET, contentDispositionAttachment,
  decodeMaybeEncodedFileName, documentMime } from '@/lib/document-files';
import { genericError } from '@/lib/logger';
import { checkRateLimit } from '@/lib/rate-limit';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Document download proxy: streams the private Storage object through
// the app so the Arabic file name survives via RFC 5987
// filename*=UTF-8''... instead of Supabase's signed-URL `download`
// option, which left "%D9%85..." names in the user's Downloads folder.
// Org is derived from the session; RLS also applies to both queries.
export async function GET(_req: Request,
  { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_RE.test(id))
    return NextResponse.json({ error: 'invalid' }, { status: 400 });
  const { supabase, user, orgId } = await orgData();
  const rl = checkRateLimit(`docDownload:${orgId}:${user.id}`, 120, 60 * 60 * 1000);
  if (!rl.ok) return NextResponse.json({ error: 'too many requests' },
    { status: 429, headers: { 'Retry-After': String(rl.retryAfterSec) } });
  if (!orgId)
    return NextResponse.json({ error: 'no organization' }, { status: 403 });
  const { data: doc, error } = await supabase.from('documents')
    .select('id, file_name, file_type, storage_path')
    .eq('id', id).eq('organization_id', orgId)
    .is('deleted_at', null).maybeSingle();
  if (error || !doc?.storage_path)
    return NextResponse.json({ error: 'document not found' }, { status: 404 });
  const { data: blob, error: dlError } = await supabase.storage
    .from(DOCUMENTS_BUCKET).download(doc.storage_path);
  if (dlError || !blob) {
    genericError(dlError, 'document_download_failed', { orgId });
    return NextResponse.json({ error: 'download failed' }, { status: 502 });
  }
  const fileName = decodeMaybeEncodedFileName(doc.file_name || 'document');
  return new NextResponse(blob, {
    headers: {
      'Content-Type': documentMime(fileName, blob.type || undefined),
      'Content-Disposition': contentDispositionAttachment(fileName),
      'Content-Length': String(blob.size),
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
