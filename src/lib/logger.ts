// Structured server logging + audit-trail attempts (V-19) and generic
// client-facing errors (V-17). SERVER ONLY: never import from a client
// component. Logs are single-line JSON so Vercel/log drains can parse them.
// Never pass secrets, tokens, invite links, or personal data as fields —
// ids, event names, status codes and error codes only.

type Fields = Record<string, unknown>;

function emit(level: 'info' | 'warn' | 'error', event: string, fields?: Fields) {
  const line = JSON.stringify({
    ts: new Date().toISOString(), level, event, ...(fields ?? {}),
  });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logInfo = (event: string, fields?: Fields) => emit('info', event, fields);
export const logWarn = (event: string, fields?: Fields) => emit('warn', event, fields);

// Log an error server-side (message + PostgREST code when present) without
// leaking it to the client.
export function logError(event: string, err: unknown, fields?: Fields) {
  const e = err as { message?: string; code?: string } | null;
  emit('error', event, {
    ...fields,
    error: e?.message ? String(e.message).slice(0, 500) : 'unknown',
    ...(e?.code ? { code: String(e.code).slice(0, 50) } : {}),
  });
}

export const GENERIC_ERROR =
  'حصل خطأ، حاول مرة أخرى. (Something went wrong — please try again.)';

// V-17: return a generic message to the client; keep the real DB/provider
// error in server logs only.
export function genericError(err: unknown, event = 'action_failed',
  fields?: Fields): string {
  logError(event, err, fields);
  return GENERIC_ERROR;
}

// Best-effort audit_logs insert. NOTE: audit_logs currently has NO client
// insert policy (rows are written by security-definer functions only), so
// these inserts are denied by RLS until the DB workstream adds an audit RPC
// or insert policy — the attempt is logged at info level and never breaks
// the underlying action. Once the DB side lands, the same calls start
// recording without code changes.
export async function auditLog(supabase: any, opts: {
  organizationId: string; actorId?: string | null; action: string;
  targetTable?: string; targetId?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    const { error } = await supabase.rpc('record_audit_log', {
      p_organization_id: opts.organizationId, p_action: opts.action,
      p_target_table: opts.targetTable ?? null, p_target_id: opts.targetId ?? null,
      p_metadata: opts.metadata ?? {},
    });
    if (error) {
      logInfo('audit_insert_denied', {
        action: opts.action, code: String(error.code ?? '').slice(0, 50),
      });
    }
  } catch {
    logInfo('audit_insert_failed', { action: opts.action });
  }
}
