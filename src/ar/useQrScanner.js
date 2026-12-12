import { useCallback, useEffect, useRef, useState } from 'react';
import { useCamera } from '../data/useCamera.js';

const SCAN_WIDTH = 640; // frames reducidos: nunca se envían al servidor
const SCAN_INTERVAL_MS = 80; // ~12 fps de análisis, UI fluida
const GRACE_MS = 1500; // conserva la tarjeta si el QR sale brevemente del encuadre
const SMOOTH_FACTOR = 0.22; // lerp exponencial para evitar vibración de la tarjeta

let jsQrModulePromise = null;
function loadJsQr() {
  if (!jsQrModulePromise) {
    // Carga diferida: jsQR (~100 KB) solo se descarga al abrir el escáner QR.
    jsQrModulePromise = import('jsqr').then((m) => m.default || m);
  }
  return jsQrModulePromise;
}

function lerpCorners(prev, next) {
  if (!prev) return next;
  return next.map((p, i) => ({
    x: prev[i].x + (p.x - prev[i].x) * SMOOTH_FACTOR,
    y: prev[i].y + (p.y - prev[i].y) * SMOOTH_FACTOR,
  }));
}

// Mapea esquinas del canvas de escaneo (video escalado) a coordenadas del
// contenedor visible, compensando el recorte de `object-fit: cover`.
function toDisplayCorners(scanCorners, videoW, videoH, scanW, containerW, containerH) {
  const fullX = (p) => (p.x / scanW) * videoW;
  const fullY = (p) => (p.y / scanW) * videoW; // el escaneo conserva proporción
  const scale = Math.max(containerW / videoW, containerH / videoH);
  const offsetX = (containerW - videoW * scale) / 2;
  const offsetY = (containerH - videoH * scale) / 2;
  return scanCorners.map((p) => ({
    x: fullX(p) * scale + offsetX,
    y: fullY(p) * scale + offsetY,
  }));
}

/**
 * Cámara + bucle jsQR sobre frames reducidos. Devuelve el último código
 * decodificado con sus esquinas ya en coordenadas de pantalla (overlay).
 * No transmite nada: el análisis es 100% local.
 */
export function useQrScanner() {
  const camera = useCamera();
  const { videoRef, isActive, start, stop } = camera;

  const containerRef = useRef(null);
  const overlayRef = useRef(null);
  const scanCanvasRef = useRef(null);
  const liveRef = useRef({ lastSeenAt: 0, corners: null, raw: null, raf: 0, timer: 0 });
  const [decoded, setDecoded] = useState(null); // { raw, corners(display coords) }

  const drawOverlay = useCallback((corners, containerW, containerH) => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    if (canvas.width !== Math.round(containerW) || canvas.height !== Math.round(containerH)) {
      canvas.width = Math.round(containerW);
      canvas.height = Math.round(containerH);
    }
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!corners) return;
    ctx.strokeStyle = 'rgba(47, 95, 219, 0.95)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    corners.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.y) : ctx.lineTo(p.x, p.y)));
    ctx.closePath();
    ctx.stroke();
  }, []);

  useEffect(() => {
    if (!isActive) return undefined;
    let cancelled = false;

    const loop = async (jsQR) => {
      const video = videoRef.current;
      const container = containerRef.current;
      if (!video || !container || !video.videoWidth) {
        if (!cancelled) liveRef.current.raf = requestAnimationFrame(() => loop(jsQR));
        return;
      }
      const now = performance.now();
      if (now - liveRef.current.timer >= SCAN_INTERVAL_MS) {
        liveRef.current.timer = now;

        if (!scanCanvasRef.current) scanCanvasRef.current = document.createElement('canvas');
        const scan = scanCanvasRef.current;
        const scanH = Math.round((video.videoHeight / video.videoWidth) * SCAN_WIDTH);
        scan.width = SCAN_WIDTH;
        scan.height = scanH;
        const sctx = scan.getContext('2d', { willReadFrequently: true });
        sctx.drawImage(video, 0, 0, SCAN_WIDTH, scanH);
        const imageData = sctx.getImageData(0, 0, SCAN_WIDTH, scanH);
        const code = jsQR(imageData.data, SCAN_WIDTH, scanH, { inversionAttempts: 'attemptBoth' });

        const rect = container.getBoundingClientRect();
        if (code?.data) {
          const scanCorners = [
            code.location.topLeftCorner,
            code.location.topRightCorner,
            code.location.bottomRightCorner,
            code.location.bottomLeftCorner,
          ];
          const display = toDisplayCorners(
            scanCorners,
            video.videoWidth,
            video.videoHeight,
            SCAN_WIDTH,
            rect.width,
            rect.height,
          );
          const smoothed = lerpCorners(
            liveRef.current.raw === code.data ? liveRef.current.corners : null,
            display,
          );
          liveRef.current = {
            ...liveRef.current,
            lastSeenAt: now,
            corners: smoothed,
            raw: code.data,
          };
          drawOverlay(smoothed, rect.width, rect.height);
          // Identidad estable: si es el mismo código, no se emite estado nuevo
          // (las esquinas ya se pintan en el canvas). Evita que cada frame
          // re-dispare efectos aguas abajo, p. ej. la resolución del documento.
          setDecoded((prev) =>
            prev?.raw === code.data ? prev : { raw: code.data, corners: smoothed },
          );
        } else if (now - liveRef.current.lastSeenAt > GRACE_MS) {
          liveRef.current = { ...liveRef.current, corners: null, raw: null };
          drawOverlay(null, rect.width, rect.height);
          setDecoded(null);
        } else if (liveRef.current.corners) {
          drawOverlay(liveRef.current.corners, rect.width, rect.height);
        }
      }
      if (!cancelled) liveRef.current.raf = requestAnimationFrame(() => loop(jsQR));
    };

    loadJsQr()
      .then((jsQR) => {
        if (!cancelled) loop(jsQR);
      })
      .catch(() => {
        /* sin jsQR no hay escaneo; el componente muestra el error de cámara */
      });

    return () => {
      cancelled = true;
      cancelAnimationFrame(liveRef.current.raf);
      liveRef.current.corners = null;
      liveRef.current.raw = null;
    };
  }, [isActive, videoRef, drawOverlay]);

  const startScanner = useCallback(() => {
    setDecoded(null);
    start();
  }, [start]);

  const stopScanner = useCallback(() => {
    stop();
    setDecoded(null);
    drawOverlay(null, 1, 1);
  }, [stop, drawOverlay]);

  return {
    videoRef,
    containerRef,
    overlayRef,
    decoded,
    isActive: camera.isActive,
    isRequesting: camera.isRequesting,
    errorMessage: camera.errorMessage,
    canRetry: camera.canRetry,
    canSwitch: camera.canSwitch,
    start: startScanner,
    stop: stopScanner,
    switchCamera: camera.switchCamera,
  };
}
