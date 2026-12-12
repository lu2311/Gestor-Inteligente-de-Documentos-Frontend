import DocumentScanner from '../components/DocumentScanner';
import '../ar/ar.css';

/**
 * Módulo AR (overlays de cámara 2D; no WebXR espacial):
 * - Atelier AR: escáner documental que reutiliza el flujo móvil existente.
 *
 * El modo AR·QR Card queda TEMPORALMENTE desactivado (TASK-AR-010): su código
 * (`QrScannerView`, `useQrScanner`, `ArCard`) se conserva en el repo pero ya
 * no es accesible desde la interfaz. Reactivarlo requiere cerrar antes el
 * bloqueo H2/ADR-001 (GET /documents/:id sin autenticación), decisión aparte.
 */
export default function ArPage({ onUseDocument, onBack }) {
  return (
    <div className="ar-page">
      <div className="d-flex flex-wrap align-items-center justify-content-between gap-2 mb-3">
        <div>
          <h5 className="fw-bold mb-1">Cámara inteligente</h5>
          <p className="text-muted-soft small mb-0">
            Escaneo documental con corrección de perspectiva y filtros, sobre la cámara.
          </p>
        </div>
        <button type="button" className="btn btn-outline-secondary btn-sm" onClick={onBack}>
          Volver
        </button>
      </div>

      <div className="card-plain p-3 p-md-4">
        <DocumentScanner onConfirm={onUseDocument} onClose={onBack} />
      </div>

      <p className="text-muted-soft small mt-3">
        El reconocimiento de texto (OCR) y la clasificación los realiza el servidor con el documento
        ya enderezado; en esta pantalla verás los campos clasificados y el resumen del resultado. La
        cámara se libera al salir del módulo.
      </p>
    </div>
  );
}
