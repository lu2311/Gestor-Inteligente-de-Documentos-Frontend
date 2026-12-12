import {
  getDestinationEmail,
  getAreaByDocType,
  cleanTextEncoding,
  formatAreaName,
} from '../data/mockDocuments';
export { getDestinationEmail, getAreaByDocType, cleanTextEncoding, formatAreaName };

// Precedencia: configuración de runtime (config.js generado al arrancar el
// contenedor) > build-time (Vite, útil en desarrollo) > backend local.
const runtimeConfig =
  typeof window !== 'undefined' && window.__APP_CONFIG__ ? window.__APP_CONFIG__ : {};
const runtimeApiUrl = typeof runtimeConfig.apiUrl === 'string' ? runtimeConfig.apiUrl : '';
const buildTimeApiUrl = import.meta.env.VITE_API_URL;
const API_URL =
  runtimeApiUrl !== ''
    ? runtimeApiUrl
    : buildTimeApiUrl !== undefined && buildTimeApiUrl !== ''
      ? buildTimeApiUrl
      : typeof window !== 'undefined' && window.location.port === '5173'
        ? 'http://localhost:3000'
        : '';

export async function uploadDocument(file) {
  const formData = new FormData();
  formData.append('file', file);

  const response = await fetch(`${API_URL}/upload`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    let details = '';
    try {
      const body = await response.json();
      details = [body.error, ...(Array.isArray(body.errores) ? body.errores : [])]
        .filter(Boolean)
        .join('. ');
    } catch {
      // Keep the HTTP status when the server does not return JSON.
    }
    const error = new Error(details || `Error ${response.status}`);
    error.status = response.status;
    throw error;
  }

  return await response.json();
}

export async function uploadMobileDocument(file) {
  const formData = new FormData();
  formData.append('file', file);

  const response = await fetch(`${API_URL}/upload/mobile`, {
    method: 'POST',
    body: formData,
  });

  if (!response.ok) {
    const error = new Error(`Error ${response.status}`);
    error.status = response.status;
    throw error;
  }

  return await response.json();
}

export async function checkJobStatus(jobId) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 10000);
  try {
    const response = await fetch(`${API_URL}/upload/status/${jobId}`, {
      signal: controller.signal,
    });
    clearTimeout(timeoutId);
    if (!response.ok) throw new Error(`Error ${response.status}`);
    return await response.json();
  } catch (err) {
    clearTimeout(timeoutId);
    throw err;
  }
}

// --- Espera de jobs en cola -------------------------------------------------
// El backend procesa OCR + Gemini + generación de PDF; el presupuesto de espera
// del frontend DEBE cubrir el peor caso para que el cliente reciba el estado
// real del job (completed/failed) en lugar de rendirse antes que el backend.
// Se puede sobrescribir con JOB_TIMEOUT_MS (runtime) o VITE_JOB_TIMEOUT_MS.
export const JOB_POLL_INTERVAL_MS = 2000;
export const JOB_POLL_TIMEOUT_MS =
  Number(runtimeConfig.jobTimeoutMs) || Number(import.meta.env.VITE_JOB_TIMEOUT_MS) || 720000; // 12 min

/**
 * Consulta el estado de un job hasta que termine o hasta agotar el presupuesto.
 * @param {string} jobId
 * @param {{ onProgress?: (attempt: number, maxAttempts: number) => void }} [options]
 * @returns {Promise<{ status: 'completed', result: unknown }>}
 * @throws {Error} Si el job falla en el servidor o si se agota el tiempo.
 */
export async function waitForJob(jobId, { onProgress } = {}) {
  const maxAttempts = Math.max(1, Math.ceil(JOB_POLL_TIMEOUT_MS / JOB_POLL_INTERVAL_MS));

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await new Promise((resolve) => setTimeout(resolve, JOB_POLL_INTERVAL_MS));

    const statusResponse = await checkJobStatus(jobId);

    if (statusResponse.status === 'completed') {
      return statusResponse;
    }

    if (statusResponse.status === 'failed') {
      throw new Error(statusResponse.error || 'El procesamiento falló en el servidor');
    }

    onProgress?.(attempt, maxAttempts);
  }

  throw new Error('Tiempo de espera agotado. El servidor está ocupado, inténtalo de nuevo.');
}

export function normalizeDocument(rawDoc) {
  if (!rawDoc) return null;

  const analysis = Array.isArray(rawDoc.document_analysis)
    ? rawDoc.document_analysis[0]
    : rawDoc.document_analysis;

  const derivations = Array.isArray(rawDoc.document_derivations)
    ? rawDoc.document_derivations
    : rawDoc.document_derivations
      ? [rawDoc.document_derivations]
      : [];

  const firstDerivation = derivations[0] || {};

  // Formateo de fecha y hora local
  const dateObj = rawDoc.upload_date ? new Date(rawDoc.upload_date) : new Date();
  const fecha = isNaN(dateObj.getTime())
    ? rawDoc.fecha || ''
    : dateObj.toLocaleDateString('es-PE', { day: '2-digit', month: '2-digit', year: '2-digit' });
  const hora = isNaN(dateObj.getTime())
    ? rawDoc.hora || ''
    : dateObj.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });

  // Estado unificado
  let estado = 'Procesado';
  if (rawDoc.processing_status === 'failed' || rawDoc.estado === 'Fallido') {
    estado = 'Fallido';
  } else if (
    rawDoc.processing_status === 'processing' ||
    rawDoc.processing_status === 'pending' ||
    rawDoc.estado === 'En cola'
  ) {
    estado = 'En cola';
  }

  // Tipo y Área detectada
  const tipoDocumento =
    rawDoc.tipoDocumento ||
    analysis?.document_category ||
    (estado === 'Fallido' ? 'No identificado' : 'DOCUMENTO_GENERAL');

  const area =
    rawDoc.area ||
    firstDerivation.target_area ||
    getAreaByDocType(tipoDocumento) ||
    'INTENDENCIA_RECAUDACION_CONTROL_MASIVO';

  // Confianza calculada
  const rawConf =
    rawDoc.confianza ?? analysis?.confidence_percentage ?? (estado === 'Fallido' ? 0 : 0.98);
  const confianza = Number(rawConf) > 1 ? Number(rawConf) / 100 : Number(rawConf);
  const categoriaConfianza = Math.round(confianza * 100);

  // Metadatos extraídos como mapa de campos clave-valor
  const campos = { ...(rawDoc.campos || {}) };
  if (Array.isArray(rawDoc.extracted_metadata)) {
    rawDoc.extracted_metadata.forEach((m) => {
      if (
        m.field_name &&
        m.field_value !== null &&
        m.field_value !== undefined &&
        m.field_value !== ''
      ) {
        campos[m.field_name] = String(m.field_value);
      }
    });
  }

  const rawFileName = rawDoc.file_name || rawDoc.nombre || 'documento.pdf';
  const cleanFileName = cleanTextEncoding(rawFileName);
  const areaFormateada = formatAreaName(area);

  // URL del documento en el bucket DocumentosIA de Supabase
  const ext = cleanFileName.split('.').pop() || 'pdf';
  const fallbackStorageUrl = rawDoc.id
    ? `https://ltukivbdvxlrszjcqqfw.supabase.co/storage/v1/object/public/DocumentosIA/${rawDoc.id}.${ext}`
    : null;
  const storageUrl = rawDoc.storage_url || rawDoc.storageUrl || fallbackStorageUrl;

  const correoDerivacion = rawDoc.correoDerivacion || getDestinationEmail(tipoDocumento, area);

  const cleanResumenEjecutivo = cleanTextEncoding(
    rawDoc.resumenEjecutivo || analysis?.ai_summary || '',
  );
  const cleanResumen = cleanTextEncoding(
    rawDoc.resumen ||
      analysis?.ai_summary ||
      (estado === 'Fallido'
        ? 'El archivo no pudo ser procesado o no contiene texto legible.'
        : `Documento clasificado automáticamente como ${tipoDocumento} en área ${areaFormateada}.`),
  );

  return {
    ...rawDoc,
    id: rawDoc.id,
    nombre: cleanFileName,
    fileName: cleanFileName,
    tipoDocumento,
    area,
    areaFormateada,
    estado,
    confianza,
    categoriaConfianza,
    fecha,
    hora,
    campos,
    resumenEjecutivo: cleanResumenEjecutivo,
    resumen: cleanResumen,
    informeEjecutivo: rawDoc.informeEjecutivo || null,
    derivacion: rawDoc.derivacion || `Derivado a ${areaFormateada}`,
    correoDerivacion,
    storageUrl,
    descargaUrl: storageUrl || '#',
  };
}

export async function getDocuments() {
  const response = await fetch(`${API_URL}/documents`);
  if (!response.ok) throw new Error(`Error ${response.status}`);
  const data = await response.json();
  return (Array.isArray(data) ? data : []).map(normalizeDocument);
}

export async function searchDocuments(query) {
  const response = await fetch(`${API_URL}/documents/search?q=${encodeURIComponent(query)}`);
  if (!response.ok) throw new Error(`Error ${response.status}`);
  const data = await response.json();
  return (Array.isArray(data) ? data : []).map(normalizeDocument);
}

export async function getDocumentById(id) {
  const response = await fetch(`${API_URL}/documents/${encodeURIComponent(id)}`);
  if (!response.ok) {
    // Mensaje genérico (sin detalles del backend) y código HTTP en `status`
    // para que la UI distinga 404 / 401 / 403 / resto, como en uploadDocument.
    const error = new Error(`Error ${response.status}`);
    error.status = response.status;
    throw error;
  }
  const data = await response.json();
  return normalizeDocument(data);
}

// ==========================================
// CHAT CON GEMINI (Streaming)
// ==========================================
export async function* chatStream(message, history = [], options = {}) {
  const body = { message, history };
  if (options.includeDocuments === true) body.includeDocuments = true;

  const response = await fetch(`${API_URL}/chat/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  if (!response.ok) {
    throw new Error(`Error ${response.status} al conectar con el chat`);
  }

  const reader = response.body?.getReader();
  if (!reader) {
    throw new Error('No se recibió cuerpo de respuesta del servidor');
  }

  const decoder = new TextDecoder();
  let buffer = '';

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() || '';

      for (const line of lines) {
        if (!line.trim() || !line.startsWith('data: ')) continue;
        try {
          const chunk = JSON.parse(line.slice(6));
          yield chunk; // ✅ Ahora funciona porque es "async function*"
        } catch (e) {
          console.warn('Error al parsear chunk del chat:', e);
        }
      }
    }
  } finally {
    reader.releaseLock();
  }
}
