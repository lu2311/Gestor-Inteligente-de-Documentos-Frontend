import { contactDisplayName } from '../ar/qrContent.js';

/**
 * Tarjeta AR superpuesta al QR detectado.
 * - Documento interno: muestra metadatos (si el backend lo resolvió) y un
 *   botón explícito "Abrir documento" — nunca navega automáticamente.
 * - URL externa https: muestra dominio y un enlace explícito que el usuario
 *   pulsa si quiere abrirlo en una pestaña nueva.
 * - Texto/contacto: solo lectura. Inválido: aviso, sin acciones.
 */
export default function ArCard({ parsed, documentInfo, documentState, onOpenInternal, onRetry }) {
  if (!parsed) return null;

  if (parsed.kind === 'internal-document') {
    return (
      <div className="ar-card ar-card--internal" role="status">
        <div className="ar-card-badge">
          <i className="bi bi-file-earmark-text" aria-hidden="true" /> Documento
        </div>
        {documentState === 'loading' && <p className="mb-1 small">Buscando documento…</p>}
        {documentState === 'not-found' && (
          <p className="mb-1 small text-danger">Documento no encontrado en el gestor.</p>
        )}
        {documentState === 'unauthorized' && (
          <p className="mb-1 small text-danger">
            Sesión no autorizada: inicia sesión y vuelve a intentarlo.
          </p>
        )}
        {documentState === 'forbidden' && (
          <p className="mb-1 small text-danger">Acceso denegado a este documento.</p>
        )}
        {documentState === 'error' && (
          <p className="mb-1 small text-danger">
            No se pudo consultar el documento. Revisa tu conexión.
          </p>
        )}
        {['not-found', 'unauthorized', 'forbidden', 'error'].includes(documentState) && onRetry && (
          <button type="button" className="btn btn-outline-primary btn-sm mt-1" onClick={onRetry}>
            Reintentar consulta
          </button>
        )}
        {documentInfo ? (
          <>
            <p className="ar-card-title">
              {documentInfo.nombre || documentInfo.tipoDocumento || 'Documento'}
            </p>
            <p className="ar-card-meta">
              {[
                documentInfo.tipoDocumento,
                documentInfo.areaFormateada || documentInfo.area,
                documentInfo.fecha,
              ]
                .filter(Boolean)
                .join(' · ')}
            </p>
          </>
        ) : (
          <p className="ar-card-meta">ID: {parsed.documentId}</p>
        )}
        <button
          type="button"
          className="btn btn-primary btn-sm mt-1"
          disabled={!documentInfo}
          onClick={() => onOpenInternal?.(parsed.documentId)}
        >
          Abrir documento
        </button>
      </div>
    );
  }

  if (parsed.kind === 'url') {
    return (
      <div className="ar-card ar-card--url" role="status">
        <div className="ar-card-badge">
          <i className="bi bi-link-45deg" aria-hidden="true" /> Enlace externo
        </div>
        <p className="ar-card-title">{parsed.hostname}</p>
        <p className="ar-card-meta ar-card-break">{parsed.url}</p>
        <a
          className="btn btn-outline-primary btn-sm mt-1"
          href={parsed.url}
          target="_blank"
          rel="noopener noreferrer"
        >
          Abrir enlace
        </a>
      </div>
    );
  }

  if (parsed.kind === 'contact') {
    const name = contactDisplayName(parsed.text);
    return (
      <div className="ar-card ar-card--contact" role="status">
        <div className="ar-card-badge">
          <i className="bi bi-person-vcard" aria-hidden="true" /> Contacto
        </div>
        <p className="ar-card-title">{name || 'Tarjeta de contacto'}</p>
        <p className="ar-card-meta ar-card-break">{parsed.text}</p>
      </div>
    );
  }

  if (parsed.kind === 'invalid') {
    return (
      <div className="ar-card ar-card--invalid" role="status">
        <div className="ar-card-badge">
          <i className="bi bi-exclamation-triangle" aria-hidden="true" /> Código no válido
        </div>
        <p className="ar-card-meta mb-0">{parsed.reason}</p>
        <p className="ar-card-meta mb-0">
          Esquema o formato no permitido; no se realizará ninguna acción.
        </p>
      </div>
    );
  }

  return (
    <div className="ar-card ar-card--text" role="status">
      <div className="ar-card-badge">
        <i className="bi bi-qr-code" aria-hidden="true" /> Texto
      </div>
      <p className="ar-card-meta ar-card-break mb-0">{parsed.text}</p>
    </div>
  );
}
