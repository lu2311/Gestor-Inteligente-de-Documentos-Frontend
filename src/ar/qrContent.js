// Parser/validador de contenido QR.
//
// Formato interno inequívoco de documento (único que permite consultar el backend):
//   GID-DOC:<uuid>                                  (prefijo literal, sin ambigüedad)
//   {"type":"gestor-documento","documentId":"<uuid>"}
// Cualquier otro QR se clasifica como URL https externa (solo si el esquema es
// exactamente https:), contacto vCard o texto. NUNCA se navega automáticamente
// a un destino externo ni se consulta un UUID desnudo: un UUID suelto es texto.

export const INTERNAL_QR_PREFIX = 'GID-DOC:';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i;
const DANGEROUS_SCHEMES = new Set([
  'javascript',
  'data',
  'vbscript',
  'file',
  'blob',
  'intent',
  'intent',
  'android-app',
  'content',
  'mailto',
  'tel',
  'sms',
  'ftp',
]);
const MAX_CONTENT_CHARS = 2048;

export function isUuid(value) {
  return typeof value === 'string' && UUID_RE.test(value.trim());
}

export function buildInternalQrContent(documentId) {
  if (!isUuid(documentId)) throw new Error('documentId no es un UUID válido');
  return `${INTERNAL_QR_PREFIX}${documentId.trim().toLowerCase()}`;
}

/**
 * Clasifica el texto crudo de un QR. Función pura, sin efectos secundarios.
 * @returns {{kind:'internal-document', documentId:string, format:string}
 *          | {kind:'url', url:string, hostname:string}
 *          | {kind:'contact', text:string}
 *          | {kind:'text', text:string}
 *          | {kind:'invalid', reason:string}}
 */
export function parseQrContent(raw) {
  if (typeof raw !== 'string' || raw.trim() === '') {
    return { kind: 'invalid', reason: 'Contenido vacío' };
  }
  const text = raw.trim();
  if (text.length > MAX_CONTENT_CHARS) {
    return { kind: 'invalid', reason: 'Contenido demasiado largo' };
  }
  const hasForbiddenControl = [...text].some((ch) => {
    const code = ch.charCodeAt(0);
    return (code < 32 && code !== 9 && code !== 10 && code !== 13) || code === 127;
  });
  if (hasForbiddenControl) {
    return { kind: 'invalid', reason: 'Contenido con caracteres de control' };
  }

  // 1) Formato interno por prefijo.
  if (text.toUpperCase().startsWith(INTERNAL_QR_PREFIX)) {
    const id = text.slice(INTERNAL_QR_PREFIX.length).trim();
    if (!isUuid(id)) {
      return { kind: 'invalid', reason: 'Identificador de documento no válido' };
    }
    return { kind: 'internal-document', documentId: id.toLowerCase(), format: 'prefix' };
  }

  // 2) Formato interno JSON (validación estricta de tipo y UUID).
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        if (parsed.type === 'gestor-documento') {
          if (!isUuid(parsed.documentId)) {
            return { kind: 'invalid', reason: 'documentId del QR no es un UUID válido' };
          }
          return {
            kind: 'internal-document',
            documentId: String(parsed.documentId).trim().toLowerCase(),
            format: 'json',
          };
        }
        // JSON ajeno: se muestra como texto, sin interpretar claves parecidas.
        return { kind: 'text', text };
      }
    } catch {
      return { kind: 'text', text };
    }
  }

  // 3) vCard: solo lectura informativa, sin acciones automáticas.
  if (/^BEGIN:VCARD\b/i.test(text)) {
    return { kind: 'contact', text };
  }

  // 4) URL: únicamente https:, sin credenciales incrustadas.
  const schemeMatch = text.match(SCHEME_RE);
  if (schemeMatch) {
    const scheme = schemeMatch[1].toLowerCase();
    if (DANGEROUS_SCHEMES.has(scheme)) {
      return { kind: 'invalid', reason: `Esquema no permitido: ${scheme}:` };
    }
    if (scheme !== 'https') {
      return { kind: 'invalid', reason: 'Solo se permiten enlaces https:' };
    }
    try {
      const url = new URL(text);
      if (url.protocol !== 'https:') {
        return { kind: 'invalid', reason: 'Solo se permiten enlaces https:' };
      }
      if (url.username || url.password) {
        return { kind: 'invalid', reason: 'Enlace con credenciales no permitido' };
      }
      return { kind: 'url', url: url.href, hostname: url.hostname };
    } catch {
      return { kind: 'invalid', reason: 'URL no válida' };
    }
  }

  // 5) Texto libre (incluye UUID desnudos: NO se consultan sin el prefijo).
  return { kind: 'text', text };
}

/** Extrae el nombre legible de una vCard, si existe (FN o N). */
export function contactDisplayName(text) {
  const match =
    String(text).match(/^FN[^:\n]*:(.+)$/m) || String(text).match(/^N[^:\n]*:([^;]+);([^;]+)/m);
  if (!match) return null;
  const name = match.length > 2 ? `${match[2]} ${match[1]}`.trim() : match[1].trim();
  return name.replace(/\s+/g, ' ').slice(0, 120) || null;
}
