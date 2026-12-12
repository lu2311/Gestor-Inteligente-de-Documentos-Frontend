// Rastreador de resolución de documentos QR por identidad estable.
//
// El escáner emite detecciones a ~12 fps: el mismo código genera decenas de
// actualizaciones mientras una consulta al backend sigue en vuelo. Este
// módulo garantiza, por `documentId` (estable, primitivo):
//  - una sola consulta por documento mientras está pendiente o ya resuelto;
//  - que una respuesta antigua nunca sobrescriba al QR actual (secuencia);
//  - que un QR distinto inicie una resolución nueva;
//  - que los errores no se cacheen (reintentar al volver a presentar el QR).
//
// Es lógica pura sin React ni temporizadores propios: el llamador inyecta
// `resolveDocument(id) -> Promise<documento>` (con `error.status` si aplica).
//
// Caché de éxitos: LRU acotada (`maxSettled`, por defecto 20 documentos; 0 la
// desactiva). Un hit refresca la posición. Las consultas en vuelo no se
// duplican: volver a un documento pendiente lo reactiva como actual.

export function createDocumentResolutionTracker(resolveDocument, { maxSettled = 20 } = {}) {
  if (typeof resolveDocument !== 'function') {
    throw new Error('Se requiere una función resolveDocument');
  }
  const capacity = Number.isFinite(maxSettled) ? Math.max(0, Math.floor(maxSettled)) : 20;

  let sequence = 0;
  const pending = new Map(); // documentId -> { promise, sequence }
  const settled = new Map(); // documentId -> documento (LRU: orden de inserción)
  let current = { documentId: null, status: 'idle', document: null, error: null };

  function cacheSettled(documentId, document) {
    if (capacity === 0) return;
    settled.delete(documentId);
    settled.set(documentId, document);
    while (settled.size > capacity) {
      settled.delete(settled.keys().next().value); // expulsa el menos reciente
    }
  }

  function request(documentId) {
    if (typeof documentId !== 'string' || documentId === '') {
      return Promise.reject(new Error('documentId no válido'));
    }

    if (settled.has(documentId)) {
      sequence += 1; // invalida cualquier otra consulta en vuelo
      const document = settled.get(documentId);
      settled.delete(documentId); // LRU: refresca como el más reciente
      settled.set(documentId, document);
      current = { documentId, status: 'ok', document, error: null };
      return Promise.resolve(document);
    }

    const inFlight = pending.get(documentId);
    if (inFlight) {
      // Frames repetidos del QR actual: misma consulta, sin tocar la secuencia.
      // A→B→A con A aún en vuelo: A vuelve a ser el QR actual, así que su
      // entrada adopta una secuencia nueva y su resultado podrá hacerse
      // vigente al llegar (sin duplicar la consulta en curso).
      const isCurrentLoading = current.documentId === documentId && current.status === 'loading';
      if (!isCurrentLoading) {
        inFlight.sequence = sequence += 1;
        current = { documentId, status: 'loading', document: null, error: null };
      }
      return inFlight.promise;
    }

    const entry = { sequence: (sequence += 1), promise: null };
    current = { documentId, status: 'loading', document: null, error: null };

    entry.promise = (async () => {
      try {
        const document = await resolveDocument(documentId);
        if (entry.sequence === sequence) {
          cacheSettled(documentId, document);
          current = { documentId, status: 'ok', document, error: null };
        }
        return document;
      } catch (error) {
        if (entry.sequence === sequence) {
          current = { documentId, status: 'error', document: null, error };
        }
        throw error;
      } finally {
        if (pending.get(documentId) === entry) pending.delete(documentId);
      }
    })();
    pending.set(documentId, entry);
    return entry.promise;
  }

  return {
    request,
    getCurrent: () => current,
    isCurrent: (documentId, status) =>
      current.documentId === documentId && (status === undefined || current.status === status),
  };
}
