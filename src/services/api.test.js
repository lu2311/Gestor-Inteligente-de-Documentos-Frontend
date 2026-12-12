import { afterEach, describe, expect, it, vi } from 'vitest';
import { getDocumentById } from './api.js';

const DOC_ID = '11111111-1111-4111-8111-111111111111';

function stubFetch(impl) {
  globalThis.fetch = vi.fn(impl);
  return globalThis.fetch;
}

afterEach(() => {
  vi.restoreAllMocks();
  delete globalThis.fetch;
});

describe('getDocumentById — propagación de error.status (TASK-AR-005)', () => {
  it.each([
    [404, 'documento inexistente'],
    [401, 'sesión no autorizada'],
    [403, 'acceso denegado'],
    [500, 'error temporal del servidor'],
  ])('HTTP %s (%s) rechaza con error.status y mensaje genérico', async (status) => {
    stubFetch(async () => ({
      ok: false,
      status,
      json: async () => ({ error: 'detalle interno que no debe exponerse', sql: 'SELECT…' }),
    }));

    await expect(getDocumentById(DOC_ID)).rejects.toMatchObject({ status });
    await expect(getDocumentById(DOC_ID)).rejects.toThrow(`Error ${status}`);
  });

  it('error de red: rechaza sin status (la UI lo trata como error temporal)', async () => {
    stubFetch(async () => {
      throw new TypeError('Failed to fetch');
    });
    await expect(getDocumentById(DOC_ID)).rejects.toThrow('Failed to fetch');
    await getDocumentById(DOC_ID).catch((err) => {
      expect(err.status).toBeUndefined();
    });
  });

  it('codifica el identificador en la URL', async () => {
    const fetchMock = stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: 'x', file_name: 'doc.pdf' }),
    }));
    await getDocumentById('a/b c?d=e');
    expect(fetchMock.mock.calls[0][0]).toContain('/documents/a%2Fb%20c%3Fd%3De');
  });

  it('resuelve y normaliza el documento en caso de éxito', async () => {
    stubFetch(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ id: DOC_ID, file_name: 'contrato.pdf', tipoDocumento: 'CONTRATO' }),
    }));
    const doc = await getDocumentById(DOC_ID);
    expect(doc.id).toBe(DOC_ID);
    expect(doc.nombre).toBe('contrato.pdf');
    expect(doc.tipoDocumento).toBe('CONTRATO');
  });
});
