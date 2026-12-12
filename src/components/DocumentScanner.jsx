import { useEffect, useRef, useState } from 'react';
import { useCamera } from '../data/useCamera';
import {
  DOCUMENT_FILTERS,
  applyDocumentFilter,
  defaultCorners,
  detectDocument,
  rotateCornerOrder,
  validateCorners,
  warpDocument,
} from '../ar/documentGeometry.js';

const CORNER_LABELS = [
  'Superior izquierda',
  'Superior derecha',
  'Inferior derecha',
  'Inferior izquierda',
];
const MAX_SOURCE_DIM = 1920;
const MAX_OUTPUT_DIM = 1600;

function canvasToJpegFile(canvas) {
  return new Promise((resolve) => {
    canvas.toBlob(
      (blob) =>
        resolve(
          blob
            ? new File([blob], `escaneo_${new Date().toISOString().replace(/[:.]/g, '-')}.jpg`, {
                type: 'image/jpeg',
                lastModified: Date.now(),
              })
            : null,
        ),
      'image/jpeg',
      0.92,
    );
  });
}

/**
 * Atelier AR — escáner documental:
 * cámara (useCamera existente) → captura → detección ligera propia de
 * esquinas (con ajuste manual por arrastre) → homografía proyectiva →
 * filtro → el File resultante entra por el flujo móvil ya existente.
 * Sin WebXR: es un overlay de cámara 2D. Sin subida de frames continuos.
 */
export default function DocumentScanner({ onConfirm, onClose }) {
  const {
    videoRef,
    errorMessage,
    canRetry,
    isActive,
    isRequesting,
    canSwitch,
    start,
    stop,
    switchCamera,
  } = useCamera();

  const [stage, setStage] = useState('camera'); // camera | edit
  const [corners, setCorners] = useState(() => defaultCorners());
  const [detected, setDetected] = useState(false);
  const [clipped, setClipped] = useState(false);
  const [filter, setFilter] = useState('enhanced');
  const [sourceUrl, setSourceUrl] = useState(null);
  const [previewUrl, setPreviewUrl] = useState(null);
  const [cornerError, setCornerError] = useState('');
  // Giros de 90° en sentido horario aplicados SOLO a la asignación de
  // esquinas al enderezar (no mueve las coordenadas editables).
  const [rotation, setRotation] = useState(0);
  const [processing, setProcessing] = useState(false);
  const [dragIndex, setDragIndex] = useState(null);

  const sourceCanvasRef = useRef(null);
  const frameRef = useRef(null);
  const previewFileRef = useRef(null);
  const cornersRef = useRef(corners);
  cornersRef.current = corners;
  const filterRef = useRef(filter);
  filterRef.current = filter;
  const rotationRef = useRef(rotation);
  rotationRef.current = rotation;

  useEffect(() => {
    start();
    return () => stop();
  }, [start, stop]);

  useEffect(
    () => () => {
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    },
    [sourceUrl, previewUrl],
  );

  // Genera (o regenera) la vista previa enderezada y guarda el File listo.
  const buildPreview = async (nextCorners = cornersRef.current, nextFilter = filterRef.current) => {
    const src = sourceCanvasRef.current;
    if (!src) return null;
    const warped = warpDocument(src, rotateCornerOrder(nextCorners, rotationRef.current), {
      maxDim: MAX_OUTPUT_DIM,
    });
    const filtered = applyDocumentFilter(warped, nextFilter);
    const file = await canvasToJpegFile(filtered);
    if (!file) throw new Error('No se pudo generar la imagen del documento');
    previewFileRef.current = file;
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return URL.createObjectURL(file);
    });
    return file;
  };

  const refreshPreview = async () => {
    setProcessing(true);
    setCornerError('');
    try {
      await buildPreview();
    } catch (err) {
      setCornerError(err.message || 'No se pudo enderezar el documento');
    } finally {
      setProcessing(false);
    }
  };

  // Captura un frame, lo vuelca a canvas y sugiere esquinas (fallback manual).
  const handleCapture = async () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    setProcessing(true);
    setCornerError('');
    try {
      const scale = Math.min(1, MAX_SOURCE_DIM / Math.max(video.videoWidth, video.videoHeight));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(video.videoWidth * scale);
      canvas.height = Math.round(video.videoHeight * scale);
      canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
      sourceCanvasRef.current = canvas;

      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      const imageData = ctx.getImageData(0, 0, canvas.width, canvas.height);
      const detection = detectDocument(imageData);
      const initial = detection?.corners || defaultCorners();
      setCorners(initial);
      cornersRef.current = initial;
      setDetected(Boolean(detection));
      setClipped(Boolean(detection?.clipped));
      setRotation(0);
      rotationRef.current = 0;

      const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.92));
      if (blob) {
        setSourceUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(blob);
        });
      }
      stop();
      setStage('edit');
      await buildPreview(initial, filterRef.current);
    } catch (err) {
      setCornerError(err.message || 'No se pudo procesar la captura');
    } finally {
      setProcessing(false);
    }
  };

  const handleRetake = () => {
    setStage('camera');
    setPreviewUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    previewFileRef.current = null;
    setClipped(false);
    setRotation(0);
    rotationRef.current = 0;
    start();
  };

  const applyFilter = async (nextFilter) => {
    setFilter(nextFilter);
    filterRef.current = nextFilter;
    setProcessing(true);
    setCornerError('');
    try {
      await buildPreview(cornersRef.current, nextFilter);
    } catch (err) {
      setCornerError(err.message || 'No se pudo aplicar el filtro');
    } finally {
      setProcessing(false);
    }
  };

  // Gira la salida ±90° (asignación de esquinas) y regenera la vista previa;
  // las coordenadas editables no cambian.
  const rotateOutput = async (delta) => {
    const next = (((rotationRef.current + delta) % 4) + 4) % 4;
    rotationRef.current = next;
    setRotation(next);
    setProcessing(true);
    setCornerError('');
    try {
      await buildPreview(cornersRef.current, filterRef.current);
    } catch (err) {
      setCornerError(err.message || 'No se pudo girar el documento');
    } finally {
      setProcessing(false);
    }
  };

  const handleConfirm = async () => {
    setProcessing(true);
    setCornerError('');
    try {
      const check = validateCorners(cornersRef.current);
      if (!check.valid) {
        setCornerError(check.reason || 'Ajusta las esquinas antes de continuar');
        return;
      }
      const file = await buildPreview();
      if (!file) throw new Error('No se pudo generar el documento');
      onConfirm({ file, nombre: file.name, size: `${(file.size / (1024 * 1024)).toFixed(2)} MB` });
    } catch (err) {
      setCornerError(err.message || 'No se pudo preparar el documento');
    } finally {
      setProcessing(false);
    }
  };

  // --- Arrastre de esquinas (puntero: mouse + tacto) ---
  const pointerToNormalized = (event) => {
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect) return null;
    return {
      x: Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (event.clientY - rect.top) / rect.height)),
    };
  };

  const handleCornerMove = (event) => {
    if (dragIndex === null) return;
    const point = pointerToNormalized(event);
    if (!point) return;
    setCorners((prev) => {
      const next = prev.map((c, i) => (i === dragIndex ? point : c));
      cornersRef.current = next;
      return next;
    });
  };

  const handleCornerRelease = async () => {
    if (dragIndex === null) return;
    setDragIndex(null);
    const check = validateCorners(cornersRef.current);
    setCornerError(check.valid ? '' : check.reason || 'Cuadrilátero no válido');
    if (check.valid) await refreshPreview();
  };

  if (stage === 'camera') {
    return (
      <div className="ar-scanner">
        <div className="ar-camera-frame">
          <video ref={videoRef} autoPlay playsInline muted className="ar-video" />
          {!isActive && (
            <div className="ar-camera-overlay" role="status">
              {isRequesting ? (
                <span>Solicitando permiso de cámara…</span>
              ) : (
                <>
                  <span>{errorMessage || 'La cámara no está activa.'}</span>
                  {canRetry && (
                    <button
                      type="button"
                      className="btn btn-primary btn-sm mt-2"
                      onClick={() => start()}
                    >
                      Reintentar
                    </button>
                  )}
                </>
              )}
            </div>
          )}
          {isActive && <div className="ar-guide" aria-hidden="true" />}
        </div>

        <p className="ar-hint">
          Encuadra el documento completo y captura. Podrás ajustar las esquinas antes de enviarlo.
        </p>
        {cornerError && (
          <div className="alert alert-danger py-2 small" role="alert">
            {cornerError}
          </div>
        )}

        <div className="ar-actions">
          {onClose && (
            <button type="button" className="btn btn-outline-secondary" onClick={onClose}>
              Volver
            </button>
          )}
          {canSwitch && (
            <button type="button" className="btn btn-outline-primary" onClick={switchCamera}>
              <i className="bi bi-arrow-repeat" aria-hidden="true" /> Cambiar cámara
            </button>
          )}
          <button
            type="button"
            className="btn btn-primary"
            disabled={!isActive || processing}
            onClick={handleCapture}
          >
            <i className="bi bi-camera" aria-hidden="true" />{' '}
            {processing ? 'Procesando…' : 'Capturar'}
          </button>
        </div>
      </div>
    );
  }

  const polygon = corners.map((c) => `${c.x * 100},${c.y * 100}`).join(' ');
  const validation = validateCorners(corners);

  return (
    <div className="ar-scanner">
      <div
        ref={frameRef}
        className="ar-frame"
        onPointerMove={handleCornerMove}
        onPointerUp={handleCornerRelease}
        onPointerLeave={handleCornerRelease}
        role="presentation"
      >
        {sourceUrl && (
          <img
            src={sourceUrl}
            alt="Documento capturado"
            className="ar-frame-img"
            draggable={false}
          />
        )}
        <svg
          className="ar-frame-svg"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polygon points={polygon} className="ar-quad" vectorEffect="non-scaling-stroke" />
        </svg>
        {corners.map((c, i) => (
          <button
            key={CORNER_LABELS[i]}
            type="button"
            className={`ar-handle${dragIndex === i ? ' is-dragging' : ''}`}
            style={{ left: `${c.x * 100}%`, top: `${c.y * 100}%` }}
            aria-label={`Esquina ${CORNER_LABELS[i]}. Arrastra para corregir.`}
            onPointerDown={(event) => {
              event.currentTarget.setPointerCapture?.(event.pointerId);
              setDragIndex(i);
            }}
          >
            {i + 1}
          </button>
        ))}
      </div>

      {clipped && (
        <div className="alert alert-warning py-2 small" role="alert">
          El documento parece cortado por el borde de la foto: el resultado puede perder contenido.
          Pulsa «Repetir captura» y encuadra el documento completo, o ajusta las esquinas
          manualmente si las partes visibles son suficientes.
        </div>
      )}

      <p className="ar-hint">
        {detected
          ? 'Esquinas detectadas automáticamente. Arrástralas si hace falta corregirlas.'
          : 'No se detectó el documento con seguridad: ajusta las 4 esquinas arrastrando los marcadores.'}
      </p>
      {cornerError && (
        <div className="alert alert-danger py-2 small" role="alert">
          {cornerError}
        </div>
      )}
      {!validation.valid && !cornerError && (
        <div className="alert alert-warning py-2 small" role="status">
          {validation.reason}
        </div>
      )}

      <div className="ar-filters" role="group" aria-label="Filtro del documento">
        {DOCUMENT_FILTERS.map((f) => (
          <button
            key={f.id}
            type="button"
            className={`btn btn-sm ${filter === f.id ? 'btn-primary' : 'btn-outline-primary'}`}
            disabled={processing}
            onClick={() => applyFilter(f.id)}
          >
            {f.label}
          </button>
        ))}
      </div>

      {previewUrl && (
        <figure className="ar-preview">
          <img src={previewUrl} alt="Vista previa del documento enderezado" />
          <figcaption>Vista previa enderezada (homografía proyectiva)</figcaption>
        </figure>
      )}

      <div className="ar-actions" role="group" aria-label="Rotación de la salida">
        <span className="small text-muted-soft">Giro de salida: {rotation * 90}°</span>
        <button
          type="button"
          className="btn btn-outline-primary btn-sm"
          disabled={processing}
          onClick={() => rotateOutput(-1)}
          aria-label="Girar salida 90 grados a la izquierda"
        >
          <i className="bi bi-arrow-counterclockwise" aria-hidden="true" /> Izquierda
        </button>
        <button
          type="button"
          className="btn btn-outline-primary btn-sm"
          disabled={processing}
          onClick={() => rotateOutput(1)}
          aria-label="Girar salida 90 grados a la derecha"
        >
          <i className="bi bi-arrow-clockwise" aria-hidden="true" /> Derecha
        </button>
      </div>

      <div className="ar-actions">
        <button
          type="button"
          className="btn btn-outline-secondary"
          disabled={processing}
          onClick={handleRetake}
        >
          Repetir captura
        </button>
        <button
          type="button"
          className="btn btn-outline-primary"
          disabled={processing || !validation.valid}
          onClick={refreshPreview}
        >
          Actualizar vista previa
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={processing || !validation.valid}
          onClick={handleConfirm}
        >
          <i className="bi bi-check-lg" aria-hidden="true" /> Usar este documento
        </button>
      </div>
    </div>
  );
}
