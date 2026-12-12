import { describe, expect, it } from 'vitest';
import { createDocumentResolutionTracker } from './qrDocumentResolution.js';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const ID_A = '11111111-1111-4111-8111-111111111111';
const ID_B = '22222222-2222-4222-8222-222222222222';

describe('createDocumentResolutionTracker — H1 (carrera por frames)', () => {
  it('retardo >80 ms con el mismo QR detectado en múltiples frames: una sola consulta y el documento aparece', async () => {
    let calls = 0;
    const tracker = createDocumentResolutionTracker(async (id) => {
      calls += 1;
      await sleep(150); // respuesta más lenta que el intervalo entre frames (~80 ms)
      return { id: `doc-${id}`, nombre: 'Documento A' };
    });

    // El escáner sigue detectando el mismo QR cada ~80 ms mientras tanto.
    const framePromises = [];
    for (let frame = 0; frame < 6; frame++) {
      framePromises.push(tracker.request(ID_A));
      await sleep(80);
    }
    const results = await Promise.all(framePromises);

    expect(calls).toBe(1); // sin consultas redundantes
    expect(results.every((d) => d.nombre === 'Documento A')).toBe(true);
    expect(tracker.getCurrent()).toMatchObject({
      documentId: ID_A,
      status: 'ok',
      document: { nombre: 'Documento A' },
    });
    expect(tracker.isCurrent(ID_A, 'ok')).toBe(true);
  });

  it('un QR diferente inicia una resolución nueva y la respuesta antigua tardía no lo sobrescribe', async () => {
    const tracker = createDocumentResolutionTracker(async (id) => {
      await sleep(id === ID_A ? 180 : 10);
      return { id, nombre: id === ID_A ? 'Documento A (lento)' : 'Documento B (rápido)' };
    });

    const promiseA = tracker.request(ID_A); // lenta
    const promiseB = tracker.request(ID_B); // rápida, pasa por delante

    const docB = await promiseB;
    expect(docB.nombre).toBe('Documento B (rápido)');
    expect(tracker.getCurrent()).toMatchObject({ documentId: ID_B, status: 'ok' });

    const lateA = await promiseA; // llega tarde, ya no es el QR actual
    expect(lateA.nombre).toBe('Documento A (lento)'); // la promesa resuelve para su llamador…
    expect(tracker.getCurrent()).toMatchObject({
      // …pero no pisa el resultado vigente
      documentId: ID_B,
      status: 'ok',
      document: { nombre: 'Documento B (rápido)' },
    });
  });

  it('re-presentar el mismo documento ya resuelto no repite la consulta', async () => {
    let calls = 0;
    const tracker = createDocumentResolutionTracker(async (id) => {
      calls += 1;
      await sleep(5);
      return { id, nombre: 'Documento A' };
    });

    await tracker.request(ID_A);
    await tracker.request(ID_B);
    const again = await tracker.request(ID_A);

    expect(calls).toBe(2);
    expect(again.nombre).toBe('Documento A');
    expect(tracker.getCurrent()).toMatchObject({ documentId: ID_A, status: 'ok' });
  });

  it('un 404 se refleja como error con status y no se cachea: al re-presentar se reintenta', async () => {
    let calls = 0;
    const tracker = createDocumentResolutionTracker(async (id) => {
      calls += 1;
      if (calls === 1) {
        const err = new Error('Error 404');
        err.status = 404;
        throw err;
      }
      return { id, nombre: 'Documento recuperado' };
    });

    await expect(tracker.request(ID_A)).rejects.toMatchObject({ status: 404 });
    expect(tracker.getCurrent()).toMatchObject({ documentId: ID_A, status: 'error' });
    expect(tracker.getCurrent().error.status).toBe(404);

    const doc = await tracker.request(ID_A);
    expect(calls).toBe(2);
    expect(doc.nombre).toBe('Documento recuperado');
    expect(tracker.getCurrent().status).toBe('ok');
  });

  it('TASK-AR-005 A→B→A: volver a un QR pendiente reactiva su resultado sin duplicar la consulta', async () => {
    let calls = 0;
    const tracker = createDocumentResolutionTracker(async (id) => {
      calls += 1;
      await sleep(id === ID_A ? 180 : 10); // A lenta, B rápida
      return { id, nombre: id === ID_A ? 'Documento A' : 'Documento B' };
    });

    const promiseA1 = tracker.request(ID_A); // A en vuelo (lenta)
    const promiseB = tracker.request(ID_B); // B en vuelo y responde primero
    await promiseB;
    expect(tracker.getCurrent()).toMatchObject({ documentId: ID_B, status: 'ok' });

    const promiseA2 = tracker.request(ID_A); // A vuelve a ser el QR actual
    expect(promiseA2).toBe(promiseA1); // misma consulta en vuelo, sin duplicar
    expect(tracker.getCurrent()).toMatchObject({ documentId: ID_A, status: 'loading' });

    const docA = await promiseA2;
    expect(docA.nombre).toBe('Documento A');
    expect(calls).toBe(2); // una por documento
    expect(tracker.isCurrent(ID_A, 'ok')).toBe(true);
    expect(tracker.getCurrent().document.nombre).toBe('Documento A');
  });

  it('TASK-AR-005 A→B→A inverso: si primero llega la respuesta antigua tras reactivar, no pisa al actual', async () => {
    const tracker = createDocumentResolutionTracker(async (id) => {
      await sleep(id === ID_B ? 180 : 10); // ahora B es la lenta
      return { id, nombre: id === ID_B ? 'Documento B (lento)' : 'Documento A (rápido)' };
    });

    const promiseA = tracker.request(ID_A);
    const promiseB1 = tracker.request(ID_B);
    await promiseA; // A llega primero, pero B ya es el QR actual: no lo pisa
    expect(tracker.getCurrent()).toMatchObject({ documentId: ID_B, status: 'loading' });

    const promiseB2 = tracker.request(ID_B); // B sigue en vuelo y vigente
    expect(promiseB2).toBe(promiseB1);
    const docB = await promiseB2;
    expect(docB.nombre).toBe('Documento B (lento)');
    expect(tracker.isCurrent(ID_B, 'ok')).toBe(true);

    // A no quedó cacheada (su respuesta era antigua): al re-presentarla se
    // consulta de nuevo y pasa a ser la vigente.
    const docA = await tracker.request(ID_A);
    expect(docA.nombre).toBe('Documento A (rápido)');
    expect(tracker.isCurrent(ID_A, 'ok')).toBe(true);
  });

  it('TASK-AR-005 una respuesta antigua que llega tras cambiar de QR no sobrescribe al actual', async () => {
    const tracker = createDocumentResolutionTracker(async (id) => {
      await sleep(id === ID_A ? 120 : 10);
      return { id, nombre: `Doc ${id === ID_A ? 'A' : 'B'}` };
    });
    const promiseA = tracker.request(ID_A); // lenta
    const promiseB = tracker.request(ID_B); // rápida y actual
    await promiseB;
    await promiseA; // llega tarde: no debe desplazar a B
    expect(tracker.getCurrent()).toMatchObject({ documentId: ID_B, status: 'ok' });
    // Y al re-presentar A se consulta de nuevo (no quedó cacheada como vigente).
    const docA = await tracker.request(ID_A);
    expect(docA.nombre).toBe('Doc A');
    expect(tracker.isCurrent(ID_A, 'ok')).toBe(true);
  });

  it('TASK-AR-005 la caché de éxitos es LRU acotada: expulsa el menos reciente y refresca al reutilizar', async () => {
    const IDS = [ID_A, ID_B, '33333333-3333-4333-8333-333333333333'];
    const calls = new Map();
    const tracker = createDocumentResolutionTracker(
      async (id) => {
        calls.set(id, (calls.get(id) || 0) + 1);
        return { id };
      },
      { maxSettled: 2 },
    );

    await tracker.request(IDS[0]); // caché: A
    await tracker.request(IDS[1]); // caché: A B
    await tracker.request(IDS[0]); // hit: refresca A -> orden B A
    await tracker.request(IDS[2]); // caché: A C (B expulsado)
    expect(calls.get(IDS[0])).toBe(1);

    await tracker.request(IDS[1]); // B fue expulsado: nueva consulta
    expect(calls.get(IDS[1])).toBe(2);
    await tracker.request(IDS[2]); // C sigue cacheado
    expect(calls.get(IDS[2])).toBe(1);
  });

  it('rechaza ids vacíos sin consultar', async () => {
    let calls = 0;
    const tracker = createDocumentResolutionTracker(async () => {
      calls += 1;
      return {};
    });
    await expect(tracker.request('')).rejects.toThrow();
    await expect(tracker.request(null)).rejects.toThrow();
    expect(calls).toBe(0);
    expect(tracker.getCurrent().status).toBe('idle');
  });
});
