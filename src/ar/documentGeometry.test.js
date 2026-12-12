import { describe, expect, it } from 'vitest';
import {
  applyHomography,
  computeHomography,
  detectDocument,
  detectDocumentCorners,
  orderCorners,
  polygonArea,
  rotateCornerOrder,
  validateCorners,
} from './documentGeometry.js';

const closeToPoint = (p, expected, eps = 1e-6) => {
  expect(Math.abs(p.x - expected.x)).toBeLessThan(eps);
  expect(Math.abs(p.y - expected.y)).toBeLessThan(eps);
};

describe('orderCorners', () => {
  it('ordena puntos desordenados como TL, TR, BR, BL', () => {
    const ordered = orderCorners([
      { x: 0.9, y: 0.8 },
      { x: 0.1, y: 0.9 },
      { x: 0.8, y: 0.1 },
      { x: 0.15, y: 0.12 },
    ]);
    expect(ordered).toEqual([
      { x: 0.15, y: 0.12 },
      { x: 0.8, y: 0.1 },
      { x: 0.9, y: 0.8 },
      { x: 0.1, y: 0.9 },
    ]);
  });

  it('M1: rectángulos rotados 0°–80° conservan sus esquinas físicas sin intercambios ni espejos', () => {
    const rotateRect = (deg, w = 0.6, h = 0.35) => {
      const t = (deg * Math.PI) / 180;
      const c = Math.cos(t);
      const s = Math.sin(t);
      // Esquinas físicas [TL, TR, BR, BL] del rectángulo girado `deg`.
      return [
        [-w / 2, -h / 2],
        [w / 2, -h / 2],
        [w / 2, h / 2],
        [-w / 2, h / 2],
      ].map(([x, y]) => ({ x: 0.5 + x * c - y * s, y: 0.5 + x * s + y * c }));
    };

    for (const deg of [0, 30, 45, 50, 60, 80]) {
      const physical = rotateRect(deg);
      // Entrada barajada cíclicamente: el orden de entrada no debe importar.
      const shuffled = [physical[2], physical[3], physical[0], physical[1]];
      const ordered = orderCorners(shuffled);

      // Convención canónica: TL = esquina superior (menor y); en estos rangos
      // la esquina física superior es la TL del documento.
      expect(ordered[0].x, `rotación ${deg}°`).toBeCloseTo(physical[0].x, 9);
      expect(ordered[0].y, `rotación ${deg}°`).toBeCloseTo(physical[0].y, 9);
      // Y el resto sigue el ciclo físico TL→TR→BR→BL, sin reflejar.
      for (let i = 0; i < 4; i++) {
        expect(ordered[i].x, `rotación ${deg}°, esquina ${i}`).toBeCloseTo(physical[i].x, 9);
        expect(ordered[i].y, `rotación ${deg}°, esquina ${i}`).toBeCloseTo(physical[i].y, 9);
      }
      expect(polygonArea(ordered), `rotación ${deg}° sin espejo`).toBeGreaterThan(0);
      expect(validateCorners(ordered).valid, `rotación ${deg}° válida`).toBe(true);
    }
  });

  it('M1: diamante (cuadrado a 45°) y rotación leve negativa', () => {
    const diamond = [
      { x: 0.5, y: 0.05 },
      { x: 0.95, y: 0.5 },
      { x: 0.5, y: 0.95 },
      { x: 0.05, y: 0.5 },
    ];
    const ordered = orderCorners([diamond[3], diamond[1], diamond[2], diamond[0]]);
    expect(ordered).toEqual(diamond);
    expect(polygonArea(ordered)).toBeGreaterThan(0);

    const t = (-20 * Math.PI) / 180;
    const c = Math.cos(t);
    const s = Math.sin(t);
    const physical = [
      [-0.3, -0.175],
      [0.3, -0.175],
      [0.3, 0.175],
      [-0.3, 0.175],
    ].map(([x, y]) => ({ x: 0.5 + x * c - y * s, y: 0.5 + x * s + y * c }));
    const neg = orderCorners(physical);
    // A −20° la esquina superior es la TR física: la convención canónica la
    // toma como TL de pantalla y sigue el ciclo horario desde ahí (salida
    // rotada respecto a lo físico, pero jamás reflejada).
    expect(neg[0].x).toBeCloseTo(physical[1].x, 9);
    expect(neg[0].y).toBeCloseTo(physical[1].y, 9);
    expect(neg[1].x).toBeCloseTo(physical[2].x, 9);
    expect(polygonArea(neg)).toBeGreaterThan(0);
  });

  it('rechaza duplicados y entradas incompletas', () => {
    expect(() =>
      orderCorners([
        { x: 0, y: 0 },
        { x: 0, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
      ]),
    ).toThrow();
    expect(() => orderCorners([{ x: 0, y: 0 }])).toThrow();
    expect(() =>
      orderCorners([
        { x: NaN, y: 0 },
        { x: 1, y: 0 },
        { x: 1, y: 1 },
        { x: 0, y: 1 },
      ]),
    ).toThrow();
  });
});

describe('orderCorners + rotateCornerOrder — TASK-AR-005 (giros -80°…80°)', () => {
  const rotateRect = (deg, w, h) => {
    const t = (deg * Math.PI) / 180;
    const c = Math.cos(t);
    const s = Math.sin(t);
    return [
      [-w / 2, -h / 2],
      [w / 2, -h / 2],
      [w / 2, h / 2],
      [-w / 2, h / 2],
    ].map(([x, y]) => ({ x: 0.5 + x * c - y * s, y: 0.5 + x * s + y * c }));
  };
  const ANGLES = [-80, -60, -45, -20, -5, 0, 5, 20, 45, 60, 80];

  it.each(ANGLES)(
    'paisaje %d°: sin reflejo en ninguna rotación; algún giro de 90° recupera la TL física',
    (deg) => {
      const physical = rotateRect(deg, 0.6, 0.35);
      const ordered = orderCorners([physical[3], physical[1], physical[0], physical[2]]);

      // Nunca espejado: área positiva y cada esquina es una esquina física.
      expect(polygonArea(ordered), `${deg}°`).toBeGreaterThan(0);
      expect(validateCorners(ordered).valid, `${deg}°`).toBe(true);
      for (const q of ordered) {
        expect(
          physical.some((p) => Math.abs(p.x - q.x) < 1e-9 && Math.abs(p.y - q.y) < 1e-9),
          `${deg}° esquina física`,
        ).toBe(true);
      }
      // El orden es un desplazamiento cíclico del ciclo físico (nunca cruzado).
      const startIdx = physical.findIndex(
        (p) => Math.abs(p.x - ordered[0].x) < 1e-9 && Math.abs(p.y - ordered[0].y) < 1e-9,
      );
      ordered.forEach((q, i) => {
        const expected = physical[(startIdx + i) % 4];
        expect(q.x, `${deg}° ciclo`).toBeCloseTo(expected.x, 9);
        expect(q.y, `${deg}° ciclo`).toBeCloseTo(expected.y, 9);
      });

      // Con giros manuales de ±90° (rotateCornerOrder) siempre puede ponerse
      // la TL física al frente: ése es el mecanismo de corrección en la UI.
      const reachable = [0, 1, 2, 3].map((k) => rotateCornerOrder(ordered, k)[0]);
      expect(
        reachable.some(
          (q) => Math.abs(q.x - physical[0].x) < 1e-9 && Math.abs(q.y - physical[0].y) < 1e-9,
        ),
        `${deg}° TL física alcanzable`,
      ).toBe(true);
    },
  );

  it.each(ANGLES)('retrato %d°: sin reflejo y TL física alcanzable con giro manual', (deg) => {
    const physical = rotateRect(deg, 0.35, 0.6);
    const ordered = orderCorners(physical);
    expect(polygonArea(ordered), `${deg}°`).toBeGreaterThan(0);
    expect(validateCorners(ordered).valid, `${deg}°`).toBe(true);
    const reachable = [0, 1, 2, 3].map((k) => rotateCornerOrder(ordered, k)[0]);
    expect(
      reachable.some(
        (q) => Math.abs(q.x - physical[0].x) < 1e-9 && Math.abs(q.y - physical[0].y) < 1e-9,
      ),
    ).toBe(true);
  });

  it('perspectiva: trapecio rotado/irregular mantiene ciclo y signo; giro manual repone la TL', () => {
    const physical = [
      { x: 0.38, y: 0.06 },
      { x: 0.66, y: 0.14 },
      { x: 0.93, y: 0.88 },
      { x: 0.07, y: 0.8 },
    ];
    const ordered = orderCorners([physical[2], physical[0], physical[3], physical[1]]);
    expect(polygonArea(ordered)).toBeGreaterThan(0);
    expect(validateCorners(ordered).valid).toBe(true);
    const startIdx = physical.findIndex((p) => p.x === ordered[0].x && p.y === ordered[0].y);
    ordered.forEach((q, i) => expect(q).toEqual(physical[(startIdx + i) % 4]));
    const fixed = [0, 1, 2, 3]
      .map((k) => rotateCornerOrder(ordered, k))
      .find((r) => r[0].x === physical[0].x);
    expect(fixed[0]).toEqual(physical[0]);
    expect(validateCorners(fixed).valid).toBe(true);
  });

  it('rotateCornerOrder: 0/1/2/3/-1 giros, no muta la entrada y conserva el conjunto de puntos', () => {
    const corners = [
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.9 },
    ];
    const snapshot = corners.map((p) => ({ ...p }));
    expect(rotateCornerOrder(corners, 0)).toEqual(corners);
    // +1 (horario): nueva TL = antigua BL; ancho/alto de salida se intercambian
    expect(rotateCornerOrder(corners, 1)).toEqual([corners[3], corners[0], corners[1], corners[2]]);
    expect(rotateCornerOrder(corners, 2)).toEqual([corners[2], corners[3], corners[0], corners[1]]);
    expect(rotateCornerOrder(corners, -1)).toEqual([
      corners[1],
      corners[2],
      corners[3],
      corners[0],
    ]);
    expect(rotateCornerOrder(corners, 5)).toEqual(rotateCornerOrder(corners, 1));
    for (const k of [0, 1, 2, 3]) {
      const rotated = rotateCornerOrder(corners, k);
      expect(polygonArea(rotated)).toBeGreaterThan(0);
      expect(validateCorners(rotated).valid).toBe(true);
      const key = (p) => `${p.x},${p.y}`;
      expect(rotated.map(key).sort()).toEqual(corners.map(key).sort());
    }
    expect(corners).toEqual(snapshot); // entrada intacta
  });
});

describe('validateCorners — M2 (orientación y degenerados)', () => {
  const cw = [
    { x: 0.1, y: 0.1 },
    { x: 0.9, y: 0.1 },
    { x: 0.9, y: 0.9 },
    { x: 0.1, y: 0.9 },
  ];

  it('acepta CW canónico y rechaza CCW (sería imagen reflejada) sin reordenar en silencio', () => {
    expect(validateCorners(cw).valid).toBe(true);
    const ccw = [cw[0], cw[3], cw[2], cw[1]];
    const result = validateCorners(ccw);
    expect(result.valid).toBe(false);
    expect(result.reason).toMatch(/orientación|TL→TR→BR→BL/i);
    // La entrada no se muta ni se "corrige" sola.
    expect(ccw).toEqual([cw[0], cw[3], cw[2], cw[1]]);
  });

  it('rechaza puntos duplicados', () => {
    const dup = [cw[0], { ...cw[0] }, cw[2], cw[3]];
    expect(validateCorners(dup).valid).toBe(false);
    expect(() => orderCorners(dup)).toThrow();
  });

  it('rechaza degenerados: colineales y de área cero', () => {
    const collinear = [
      { x: 0.1, y: 0.5 },
      { x: 0.4, y: 0.5 },
      { x: 0.6, y: 0.5 },
      { x: 0.9, y: 0.5 },
    ];
    expect(validateCorners(collinear).valid).toBe(false);
    const flat = [
      { x: 0.1, y: 0.49 },
      { x: 0.9, y: 0.49 },
      { x: 0.9, y: 0.51 },
      { x: 0.1, y: 0.51 },
    ];
    expect(validateCorners(flat).valid).toBe(false);
  });

  it('rechaza autointersectados aunque respeten el orden de la lista', () => {
    const bowtie = [
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.9, y: 0.1 },
      { x: 0.1, y: 0.9 },
    ];
    expect(validateCorners(bowtie).valid).toBe(false);
  });
});

describe('validateCorners', () => {
  it('acepta un cuadrilátero convexo ordenado', () => {
    const quad = [
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.15 },
      { x: 0.85, y: 0.9 },
      { x: 0.15, y: 0.85 },
    ];
    expect(validateCorners(quad).valid).toBe(true);
  });

  it('rechaza un cuadrilátero cruzado (bow-tie)', () => {
    const bowtie = [
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.9, y: 0.1 },
      { x: 0.1, y: 0.9 },
    ];
    expect(validateCorners(bowtie).valid).toBe(false);
  });

  it('rechaza cóncavos, fuera de rango y áreas minúsculas', () => {
    const concave = [
      { x: 0.1, y: 0.1 },
      { x: 0.9, y: 0.1 },
      { x: 0.4, y: 0.4 },
      { x: 0.1, y: 0.9 },
    ];
    expect(validateCorners(concave).valid).toBe(false);
    const out = [
      { x: -0.1, y: 0.1 },
      { x: 0.9, y: 0.1 },
      { x: 0.9, y: 0.9 },
      { x: 0.1, y: 0.9 },
    ];
    expect(validateCorners(out).valid).toBe(false);
    const tiny = [
      { x: 0.49, y: 0.49 },
      { x: 0.51, y: 0.49 },
      { x: 0.51, y: 0.51 },
      { x: 0.49, y: 0.51 },
    ];
    expect(validateCorners(tiny).valid).toBe(false);
  });
});

describe('computeHomography (proyectiva real, no bilineal)', () => {
  const unit = [
    { x: 0, y: 0 },
    { x: 1, y: 0 },
    { x: 1, y: 1 },
    { x: 0, y: 1 },
  ];
  const quad = [
    { x: 10, y: 20 },
    { x: 110, y: 30 },
    { x: 100, y: 120 },
    { x: 20, y: 110 },
  ];

  it('lleva cada esquina origen exactamente a su esquina destino', () => {
    const H = computeHomography(unit, quad);
    unit.forEach((p, i) => closeToPoint(applyHomography(H, p), quad[i], 1e-6));
  });

  it('la inversa lleva cada esquina destino de vuelta al cuadrado unidad', () => {
    const Hinv = computeHomography(quad, unit);
    quad.forEach((p, i) => closeToPoint(applyHomography(Hinv, p), unit[i], 1e-6));
  });

  it('un rectángulo alineado reduce a afín (h20 = h21 = 0) y sin división perspectiva', () => {
    const rect = [
      { x: 0, y: 0 },
      { x: 200, y: 0 },
      { x: 200, y: 100 },
      { x: 0, y: 100 },
    ];
    const H = computeHomography(unit, rect);
    expect(Math.abs(H[6])).toBeLessThan(1e-9);
    expect(Math.abs(H[7])).toBeLessThan(1e-9);
    closeToPoint(applyHomography(H, { x: 0.25, y: 0.5 }), { x: 50, y: 50 });
  });

  it('perspectiva genuina: el centro NO es el promedio de esquinas', () => {
    // Cuadrilátero fuertemente perspectivo (trapecio): el centro proyectivo
    // del cuadrado unidad difiere del punto medio aritmético.
    const trap = [
      { x: 40, y: 0 },
      { x: 60, y: 0 },
      { x: 100, y: 100 },
      { x: 0, y: 100 },
    ];
    const H = computeHomography(unit, trap);
    expect(Math.abs(H[6]) + Math.abs(H[7])).toBeGreaterThan(1e-3);
    const center = applyHomography(H, { x: 0.5, y: 0.5 });
    const arithmetic = { x: (40 + 60 + 100 + 0) / 4, y: 50 };
    expect(Math.hypot(center.x - arithmetic.x, center.y - arithmetic.y)).toBeGreaterThan(1);
    // Pero las 4 esquinas siguen siendo exactas.
    unit.forEach((p, i) => closeToPoint(applyHomography(H, p), trap[i], 1e-6));
  });

  it('rechaza correspondencias degeneradas (colineales/duplicadas)', () => {
    const degenerate = [
      { x: 0, y: 0 },
      { x: 1, y: 0 },
      { x: 2, y: 0 },
      { x: 3, y: 0 },
    ];
    expect(() => computeHomography(unit, degenerate)).toThrow();
  });
});

describe('detectDocumentCorners (sintético)', () => {
  function syntheticImage(w = 100, h = 100) {
    // Fondo oscuro, "papel" claro rectangular con margen.
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const paper = x >= 20 && x < 80 && y >= 15 && y < 85;
        const v = paper ? 240 : 30;
        data[p] = data[p + 1] = data[p + 2] = v;
        data[p + 3] = 255;
      }
    }
    return { data, width: w, height: h };
  }

  it('detecta el rectángulo claro y devuelve esquinas ordenadas válidas', () => {
    const corners = detectDocumentCorners(syntheticImage());
    expect(corners).not.toBeNull();
    expect(validateCorners(corners).valid).toBe(true);
    expect(corners[0].x).toBeCloseTo(0.19, 0);
    expect(corners[1].x).toBeCloseTo(0.79, 0);
    expect(Math.abs(polygonArea(corners))).toBeGreaterThan(0.3);
  });

  it('devuelve null en imagen uniforme (sin documento)', () => {
    const w = 60;
    const h = 60;
    const data = new Uint8ClampedArray(w * h * 4).fill(128);
    expect(detectDocumentCorners({ data, width: w, height: h })).toBeNull();
  });
});

describe('detectDocument — M3 (bordes, polaridades, rotación, ruido)', () => {
  function imageFrom(w, h, valueAt) {
    const data = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const p = (y * w + x) * 4;
        const v = valueAt(x / w, y / h, x, y);
        data[p] = data[p + 1] = data[p + 2] = v;
        data[p + 3] = 255;
      }
    }
    return { data, width: w, height: h };
  }

  it('documento completo no se marca cortado y la polaridad es bright', () => {
    const result = detectDocument(
      imageFrom(200, 200, (x, y) => (x > 0.25 && x < 0.75 && y > 0.2 && y < 0.8 ? 240 : 35)),
    );
    expect(result).not.toBeNull();
    expect(result.polarity).toBe('bright');
    expect(result.clipped).toBe(false);
  });

  it('documento que toca el borde derecho se marca clipped (no detección completa)', () => {
    const result = detectDocument(
      imageFrom(200, 200, (x, y) => (x > 0.15 && y > 0.12 && y < 0.82 ? 240 : 35)),
    );
    expect(result).not.toBeNull();
    expect(result.clipped).toBe(true);
    // Las esquinas siguen siendo utilizables para ajuste manual.
    expect(validateCorners(result.corners).valid).toBe(true);
  });

  it('ruido puntual en el borde no dispara clipped ni falsa detección', () => {
    const complete = (x, y, px, py) => {
      if (px === 199 && py < 6) return 250; // motas brillantes en el borde derecho
      return x > 0.3 && x < 0.7 && y > 0.25 && y < 0.75 ? 240 : 35;
    };
    const result = detectDocument(imageFrom(200, 200, complete));
    expect(result).not.toBeNull();
    expect(result.clipped).toBe(false);
  });

  it('documento oscuro sobre fondo claro se detecta por polaridad dark', () => {
    const result = detectDocument(
      imageFrom(200, 200, (x, y) => (x > 0.25 && x < 0.75 && y > 0.2 && y < 0.8 ? 35 : 215)),
    );
    expect(result).not.toBeNull();
    expect(result.polarity).toBe('dark');
    expect(result.clipped).toBe(false);
    expect(validateCorners(result.corners).valid).toBe(true);
  });

  it('documento rotado ~35° se detecta con esquinas válidas CW', () => {
    const t = (35 * Math.PI) / 180;
    const c = Math.cos(t);
    const s = Math.sin(t);
    const result = detectDocument(
      imageFrom(200, 200, (x, y) => {
        const dx = x - 0.5;
        const dy = y - 0.5;
        const u = dx * c + dy * s;
        const v = -dx * s + dy * c;
        return Math.abs(u) < 0.28 && Math.abs(v) < 0.18 ? 240 : 35;
      }),
    );
    expect(result).not.toBeNull();
    expect(validateCorners(result.corners).valid).toBe(true);
    expect(polygonArea(result.corners)).toBeGreaterThan(0);
    expect(result.clipped).toBe(false);
  });

  it('TASK-AR-005 esquina cortada con corrida <5% en el borde también se marca clipped', () => {
    // El borde derecho del papel solo coincide con el borde de la foto en
    // y∈[0.70,0.73] (~3% < umbral de corrida): la esquina inferior-derecha
    // queda fuera del encuadre y debe avisarse.
    const result = detectDocument(
      imageFrom(200, 200, (x, y) => {
        const xr = 0.75 + 0.4545 * (y - 0.15);
        return x > 0.15 && y > 0.15 && y < 0.73 && x < xr ? 240 : 35;
      }),
    );
    expect(result).not.toBeNull();
    expect(result.clipped).toBe(true);
  });

  it('iluminación irregular (degradado suave sobre el papel) no impide la detección', () => {
    const result = detectDocument(
      imageFrom(200, 200, (x, y) => {
        const paper = x > 0.22 && x < 0.78 && y > 0.18 && y < 0.82;
        return paper ? Math.round(185 + 70 * x) : 40;
      }),
    );
    expect(result).not.toBeNull();
    expect(result.clipped).toBe(false);
  });
});
