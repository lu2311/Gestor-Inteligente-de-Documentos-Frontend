import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQrScanner } from '../ar/useQrScanner.js';
import { parseQrContent } from '../ar/qrContent.js';
import { createDocumentResolutionTracker } from '../ar/qrDocumentResolution.js';
import ArCard from './ArCard.jsx';

/**
 * AR·QR Card — escáner QR con tarjeta superpuesta (overlay 2D de cámara,
 * no WebXR espacial). El contenido solo se interpreta tras validarlo.
 * `onResolveInternal(documentId)` debe devolver el documento normalizado
 * o lanzar si no existe; la consulta se hace una vez por código.
 */
export default function QrScannerView({ onResolveInternal, onOpenInternal, onClose }) {
  const {
    videoRef,
    containerRef,
    overlayRef,
    decoded,
    isActive,
    isRequesting,
    errorMessage,
    canRetry,
    canSwitch,
    start,
    stop,
    switchCamera,
  } = useQrScanner();

  const parsed = useMemo(() => (decoded ? parseQrContent(decoded.raw) : null), [decoded]);
  // Identidad estable del documento a resolver: primitivo, no el objeto parsed.
  const documentId = parsed?.kind === 'internal-document' ? parsed.documentId : null;

  const [documentInfo, setDocumentInfo] = useState(null);
  // idle|loading|ok|not-found|unauthorized|forbidden|error
  const [documentState, setDocumentState] = useState('idle');
  const [retryNonce, setRetryNonce] = useState(0);
  // Callback siempre actualizado sin recrear el rastreador (ref en efecto,
  // nunca mutada durante el render).
  const resolveRef = useRef(onResolveInternal);
  useEffect(() => {
    resolveRef.current = onResolveInternal;
  }, [onResolveInternal]);
  const [tracker] = useState(() => createDocumentResolutionTracker((id) => resolveRef.current(id)));
  const retryResolve = useCallback(() => setRetryNonce((n) => n + 1), []);

  useEffect(() => {
    start();
    return () => stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // La resolución depende solo del documentId: los frames repetidos del mismo
  // QR no re-ejecutan este efecto ni cancelan la consulta en vuelo. Al
  // cambiar de documento, la limpieza cancela la entrega de la respuesta
  // anterior y el rastreador descarta su resultado por secuencia.
  useEffect(() => {
    if (!documentId) {
      setDocumentInfo(null);
      setDocumentState('idle');
      return undefined;
    }

    let cancelled = false;
    const already = tracker.getCurrent();
    if (already.documentId === documentId && already.status === 'ok') {
      setDocumentInfo(already.document);
      setDocumentState('ok');
      return undefined;
    }

    setDocumentState('loading');
    setDocumentInfo(null);
    tracker
      .request(documentId)
      .then((doc) => {
        if (cancelled || !tracker.isCurrent(documentId, 'ok')) return;
        setDocumentInfo(doc);
        setDocumentState('ok');
      })
      .catch((err) => {
        if (cancelled || !tracker.isCurrent(documentId)) return;
        // Sin `status` (error de red) => error temporal reintentable.
        setDocumentState(
          err?.status === 404
            ? 'not-found'
            : err?.status === 401
              ? 'unauthorized'
              : err?.status === 403
                ? 'forbidden'
                : 'error',
        );
      });

    return () => {
      cancelled = true;
    };
  }, [documentId, tracker, retryNonce]);

  return (
    <div className="ar-scanner">
      <div ref={containerRef} className="ar-camera-frame">
        <video ref={videoRef} autoPlay playsInline muted className="ar-video" />
        <canvas ref={overlayRef} className="ar-qr-overlay" aria-hidden="true" />
        {!isActive && (
          <div className="ar-camera-overlay" role="status">
            {isRequesting ? (
              <span>Solicitando permiso de cámara…</span>
            ) : (
              <>
                <span>{errorMessage || 'La cámara no está activa.'}</span>
                {canRetry && (
                  <button type="button" className="btn btn-primary btn-sm mt-2" onClick={start}>
                    Reintentar
                  </button>
                )}
              </>
            )}
          </div>
        )}
        {isActive && !decoded && (
          <div className="ar-camera-overlay ar-camera-overlay--hint" role="status">
            <span>Apunta la cámara al código QR</span>
          </div>
        )}
      </div>

      {parsed && (
        <div className="ar-card-slot">
          <ArCard
            parsed={parsed}
            documentInfo={documentInfo}
            documentState={documentState}
            onRetry={retryResolve}
            onOpenInternal={(id) => {
              stop();
              onOpenInternal?.(id, documentInfo);
            }}
          />
        </div>
      )}

      <div className="ar-actions">
        {onClose && (
          <button
            type="button"
            className="btn btn-outline-secondary"
            onClick={() => {
              stop();
              onClose();
            }}
          >
            Volver
          </button>
        )}
        {canSwitch && isActive && (
          <button type="button" className="btn btn-outline-primary" onClick={switchCamera}>
            <i className="bi bi-arrow-repeat" aria-hidden="true" /> Cambiar cámara
          </button>
        )}
        {isActive ? (
          <button type="button" className="btn btn-outline-danger" onClick={stop}>
            Detener cámara
          </button>
        ) : (
          <button type="button" className="btn btn-primary" onClick={start}>
            Activar cámara
          </button>
        )}
      </div>

      <p className="ar-hint">
        Los enlaces externos nunca se abren automáticamente: si un QR contiene una URL https,
        deberás pulsar «Abrir enlace» expresamente.
      </p>
    </div>
  );
}
