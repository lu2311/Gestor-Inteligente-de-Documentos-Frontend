// Geometría documental: homografía proyectiva real + muestreo bilineal.
//
// La homografía H es una matriz 3x3 que mapea puntos entre dos planos:
//   [X]   [h00 h01 h02] [x]
//   [Y] ~ [h10 h11 h12] [y]        (normalizando por el tercer componente)
//   [1]   [h20 h21  1  ] [1]
// La interpolación bilineal NO es la homografía: es solo el método de
// muestreo con el que se lee el píxel fuente en la coordenada (sx, sy)
// que la homografía inversa produce para cada píxel del rectángulo destino.

const EPS = 1e-9;

function isFinitePoint(p) {
  return p && Number.isFinite(p.x) && Number.isFinite(p.y);
}

function cross(o, a, b) {
  return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
}

/** Área con signo (método shoelace) de un cuadrilátero ordenado. */
export function polygonArea(points) {
  let sum = 0;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    const q = points[(i + 1) % points.length];
    sum += p.x * q.y - q.x * p.y;
  }
  return sum / 2;
}

/**
 * Ordena 4 puntos como [TL, TR, BR, BL] con una convención canónica
 * explícita, válida también para documentos rotados:
 *  - Primero se ordenan angularmente alrededor del centroide. Con el eje y
 *    hacia abajo, `atan2` creciente recorre la pantalla en sentido horario,
 *    así que la secuencia angular es siempre el ciclo TL→TR→BR→BL (o un
 *    desplazamiento cíclico de él), sin cruces ni inversiones.
 *  - Después se rota el ciclo para empezar en TL, definida como la esquina
 *    superior-izquierda: entre las que caen en la banda superior (5 % del
 *    alto del cuadrilátero), la de menor x. La banda conserva el caso casi
 *    alineado con leve inclinación, y para un documento girado en sentido
 *    horario su esquina física TL es la única en esa banda en un rango
 *    amplio de rotaciones, a diferencia del método de sumas/diferencias,
 *    que desplaza el inicio del ciclo a partir de ~45°.
 * @returns horaria en pantalla (área con signo positiva) [TL, TR, BR, BL].
 */
export function orderCorners(points) {
  if (!Array.isArray(points) || points.length !== 4 || !points.every(isFinitePoint)) {
    throw new Error('Se requieren exactamente 4 puntos finitos');
  }
  const unique = new Set(points.map((p) => `${p.x},${p.y}`));
  if (unique.size !== 4) {
    throw new Error('Las esquinas no son 4 puntos distintos');
  }
  const cx = points.reduce((acc, p) => acc + p.x, 0) / 4;
  const cy = points.reduce((acc, p) => acc + p.y, 0) / 4;
  const angular = [...points].sort(
    (a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx),
  );
  const minY = Math.min(...angular.map((p) => p.y));
  const maxY = Math.max(...angular.map((p) => p.y));
  const bandTop = minY + 0.05 * (maxY - minY);
  let start = angular.findIndex((p) => p.y <= bandTop);
  for (let i = 0; i < 4; i++) {
    if (angular[i].y <= bandTop && angular[i].x < angular[start].x) start = i;
  }
  const rotated = [...angular.slice(start), ...angular.slice(0, start)];
  return rotated.map((p) => ({ x: p.x, y: p.y }));
}

/**
 * Valida un conjunto ORDENADO [TL, TR, BR, BL] de esquinas normalizadas
 * (o en píxeles si se pasan width/height coherentes).
 * @returns {{ valid: boolean, reason?: string }}
 */
export function validateCorners(ordered, { width = 1, height = 1, minAreaRatio = 0.02 } = {}) {
  if (!Array.isArray(ordered) || ordered.length !== 4 || !ordered.every(isFinitePoint)) {
    return { valid: false, reason: 'Faltan esquinas' };
  }
  for (const p of ordered) {
    if (p.x < -EPS || p.y < -EPS || p.x > width + EPS || p.y > height + EPS) {
      return { valid: false, reason: 'Esquina fuera de la imagen' };
    }
  }
  // Distintas y con separación mínima (evita esquinas duplicadas/pegadas).
  const minEdge = Math.min(width, height) * 0.04;
  for (let i = 0; i < 4; i++) {
    const a = ordered[i];
    const b = ordered[(i + 1) % 4];
    if (Math.hypot(b.x - a.x, b.y - a.y) < minEdge) {
      return { valid: false, reason: 'Esquinas demasiado cercanas' };
    }
  }
  // Convexidad estricta Y orientación canónica: la secuencia [TL, TR, BR, BL]
  // en coordenadas de pantalla (y hacia abajo) gira siempre en el mismo
  // sentido (giros > 0). Una orientación CCW es geométricamente convexa,
  // pero al pasarla por la homografía produciría una imagen reflejada, así
  // que se rechaza en lugar de corregirla en silencio.
  const turns = [];
  for (let i = 0; i < 4; i++) {
    const o = ordered[i];
    const a = ordered[(i + 1) % 4];
    const b = ordered[(i + 2) % 4];
    turns.push(cross(o, a, b));
  }
  if (!turns.every((t) => t > EPS)) {
    return {
      valid: false,
      reason: 'Orientación o forma no válida: se espera un cuadrilátero convexo TL→TR→BR→BL',
    };
  }
  const signedArea = polygonArea(ordered);
  if (signedArea <= 0) {
    return { valid: false, reason: 'Orientación incompatible con la convención TL→TR→BR→BL' };
  }
  const area = Math.abs(signedArea);
  if (area < minAreaRatio * width * height) {
    return { valid: false, reason: 'El área seleccionada es demasiado pequeña' };
  }
  return { valid: true };
}

/**
 * Gira la ASIGNACIÓN de esquinas en pasos de 90° sin mover las coordenadas:
 * `quarterTurns` positivo = rotar la imagen resultante 90° en sentido
 * horario por giro (newTL = anterior BL). Es un desplazamiento cíclico del
 * orden [TL,TR,BR,BL]: conserva convexidad y signo (nunca refleja), y al
 * pasar por warpDocument intercambia ancho/alto de salida según el giro.
 * Sirve para corregir manualmente la orientación legible cuando la
 * convención canónica de orderCorners (de pantalla) no coincide con la del
 * contenido fotografiado (p. ej. inclinaciones antihorarias).
 * @returns nueva matriz de esquinas (no muta la entrada).
 */
export function rotateCornerOrder(corners, quarterTurns = 1) {
  if (!Array.isArray(corners) || corners.length !== 4 || !corners.every(isFinitePoint)) {
    throw new Error('Se requieren exactamente 4 esquinas finitas');
  }
  const k = ((Math.trunc(quarterTurns) % 4) + 4) % 4;
  return corners.map((_, i) => {
    const p = corners[(i - k + 4) % 4];
    return { x: p.x, y: p.y };
  });
}

/** Esquinas por defecto (inset seguro) cuando no hay detección fiable. */
export function defaultCorners(inset = 0.08) {
  return [
    { x: inset, y: inset },
    { x: 1 - inset, y: inset },
    { x: 1 - inset, y: 1 - inset },
    { x: inset, y: 1 - inset },
  ];
}

// --- Resolución de la homografía (sistema lineal 8x8, Gauss con pivoteo) ---

function solveLinearSystem(matrix, rhs) {
  const n = rhs.length;
  const aug = matrix.map((row, i) => [...row, rhs[i]]);
  for (let col = 0; col < n; col++) {
    let pivot = col;
    for (let r = col + 1; r < n; r++) {
      if (Math.abs(aug[r][col]) > Math.abs(aug[pivot][col])) pivot = r;
    }
    if (Math.abs(aug[pivot][col]) < 1e-12) {
      throw new Error('Homografía degenerada: puntos alineados o duplicados');
    }
    [aug[col], aug[pivot]] = [aug[pivot], aug[col]];
    const div = aug[col][col];
    for (let j = col; j <= n; j++) aug[col][j] /= div;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const factor = aug[r][col];
      if (factor === 0) continue;
      for (let j = col; j <= n; j++) aug[r][j] -= factor * aug[col][j];
    }
  }
  return aug.map((row) => row[n]);
}

/**
 * Calcula la homografía 3x3 (h22 = 1) que lleva `src` sobre `dst`:
 * 4 correspondencias exactas definen una única proyectividad.
 * @returns {number[]} [h00,h01,h02, h10,h11,h12, h20,h21, 1]
 */
export function computeHomography(src, dst) {
  if (
    !Array.isArray(src) ||
    !Array.isArray(dst) ||
    src.length !== 4 ||
    dst.length !== 4 ||
    !src.every(isFinitePoint) ||
    !dst.every(isFinitePoint)
  ) {
    throw new Error('Se requieren 4 correspondencias finitas');
  }
  const A = [];
  const b = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = src[i];
    const { x: X, y: Y } = dst[i];
    A.push([x, y, 1, 0, 0, 0, -X * x, -X * y]);
    b.push(X);
    A.push([0, 0, 0, x, y, 1, -Y * x, -Y * y]);
    b.push(Y);
  }
  const h = solveLinearSystem(A, b);
  return [h[0], h[1], h[2], h[3], h[4], h[5], h[6], h[7], 1];
}

/** Aplica H a un punto, dividiendo por el tercer componente (perspectiva). */
export function applyHomography(H, point) {
  const denom = H[6] * point.x + H[7] * point.y + H[8];
  if (Math.abs(denom) < EPS) throw new Error('Punto en la línea del horizonte (denominador ~0)');
  return {
    x: (H[0] * point.x + H[1] * point.y + H[2]) / denom,
    y: (H[3] * point.x + H[4] * point.y + H[5]) / denom,
  };
}

// --- Enderezado (warp): homografía rectángulo→cuadrilátero + muestreo bilineal ---

function estimateOutputSize(pxCorners, maxDim) {
  const dist = (a, b) => Math.hypot(b.x - a.x, b.y - a.y);
  const avgW = (dist(pxCorners[0], pxCorners[1]) + dist(pxCorners[3], pxCorners[2])) / 2;
  const avgH = (dist(pxCorners[0], pxCorners[3]) + dist(pxCorners[1], pxCorners[2])) / 2;
  const scale = maxDim / Math.max(avgW, avgH, 1);
  const capped = Math.min(maxDim, Math.max(avgW, avgH));
  void scale;
  return {
    width: Math.max(1, Math.round(avgW * (capped / Math.max(avgW, avgH)))),
    height: Math.max(1, Math.round(avgH * (capped / Math.max(avgW, avgH)))),
  };
}

/**
 * Endereza el cuadrilátero `normCorners` [TL,TR,BR,BL] (normalizado 0..1)
 * de un canvas fuente a un rectángulo. Para cada píxel destino se calcula
 * su coordenada fuente con la homografía inversa (rect→quad) y se muestrea
 * con interpolación bilineal.
 */
export function warpDocument(sourceCanvas, normCorners, { maxDim = 1600 } = {}) {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;
  const pxCorners = normCorners.map((c) => ({ x: c.x * sw, y: c.y * sh }));
  const check = validateCorners(pxCorners, { width: sw, height: sh });
  if (!check.valid) throw new Error(check.reason || 'Esquinas no válidas');

  const { width: outW, height: outH } = estimateOutputSize(pxCorners, maxDim);
  const rectCorners = [
    { x: 0, y: 0 },
    { x: outW - 1, y: 0 },
    { x: outW - 1, y: outH - 1 },
    { x: 0, y: outH - 1 },
  ];
  // Homografía destino→fuente (la inversa de la que lleva el quad al rect).
  const H = computeHomography(rectCorners, pxCorners);

  const srcCtx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  const srcPx = srcCtx.getImageData(0, 0, sw, sh).data;

  const outCanvas = document.createElement('canvas');
  outCanvas.width = outW;
  outCanvas.height = outH;
  const outCtx = outCanvas.getContext('2d', { willReadFrequently: true });
  const outImg = outCtx.createImageData(outW, outH);
  const outPx = outImg.data;

  const maxSrcX = sw - 1;
  const maxSrcY = sh - 1;
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

  for (let y = 0; y < outH; y++) {
    for (let x = 0; x < outW; x++) {
      const s = applyHomography(H, { x, y });
      const x0 = clamp(Math.floor(s.x), 0, maxSrcX);
      const y0 = clamp(Math.floor(s.y), 0, maxSrcY);
      const x1 = Math.min(maxSrcX, x0 + 1);
      const y1 = Math.min(maxSrcY, y0 + 1);
      const fx = clamp(s.x - x0, 0, 1);
      const fy = clamp(s.y - y0, 0, 1);
      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;
      const i00 = (y0 * sw + x0) * 4;
      const i10 = (y0 * sw + x1) * 4;
      const i01 = (y1 * sw + x0) * 4;
      const i11 = (y1 * sw + x1) * 4;
      const di = (y * outW + x) * 4;
      for (let c = 0; c < 3; c++) {
        outPx[di + c] = Math.round(
          srcPx[i00 + c] * w00 + srcPx[i10 + c] * w10 + srcPx[i01 + c] * w01 + srcPx[i11 + c] * w11,
        );
      }
      outPx[di + 3] = 255;
    }
  }
  outCtx.putImageData(outImg, 0, 0);
  return outCanvas;
}

// --- Filtros documentales ---

function otsuThreshold(luminances) {
  const hist = new Array(256).fill(0);
  for (const v of luminances) hist[v]++;
  const total = luminances.length;
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 128;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > maxVar) {
      maxVar = between;
      threshold = t;
    }
  }
  return threshold;
}

export const DOCUMENT_FILTERS = [
  { id: 'enhanced', label: 'Mejorado' },
  { id: 'original', label: 'Original' },
  { id: 'gray', label: 'Escala de grises' },
  { id: 'bw', label: 'Blanco y negro' },
];

/** Aplica un filtro documental sobre un canvas ya enderezado. */
export function applyDocumentFilter(baseCanvas, mode = 'enhanced') {
  const w = baseCanvas.width;
  const h = baseCanvas.height;
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  const ctx = out.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(baseCanvas, 0, 0);
  if (mode === 'original') return out;

  const img = ctx.getImageData(0, 0, w, h);
  const px = img.data;
  const total = w * h;

  let threshold = 160;
  if (mode === 'bw') {
    const lums = new Uint8Array(total);
    for (let i = 0; i < total; i++) {
      const p = i * 4;
      lums[i] = Math.round(0.299 * px[p] + 0.587 * px[p + 1] + 0.114 * px[p + 2]);
    }
    threshold = otsuThreshold(lums);
  }

  for (let i = 0; i < total; i++) {
    const p = i * 4;
    if (mode === 'gray') {
      const v = Math.round(0.299 * px[p] + 0.587 * px[p + 1] + 0.114 * px[p + 2]);
      px[p] = px[p + 1] = px[p + 2] = v;
    } else if (mode === 'bw') {
      const lum = 0.299 * px[p] + 0.587 * px[p + 1] + 0.114 * px[p + 2];
      const v = lum >= threshold ? 255 : 0;
      px[p] = px[p + 1] = px[p + 2] = v;
    } else {
      // enhanced: curva S suave (blanquea papel, profundiza tinta)
      for (let c = 0; c < 3; c++) {
        px[p + c] = Math.max(0, Math.min(255, (px[p + c] - 128) * 1.22 + 134));
      }
    }
    px[p + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

// --- Detección ligera propia (sin OpenCV) ---
// Trabajo sobre una miniatura: gris + Otsu, componente brillante mayor,
// casco convexo y selección de 4 extremos. Solo sugiere esquinas; si no es
// fiable devuelve null y la UI usa las esquinas por defecto con ajuste manual.

function convexHull(points) {
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const unique = sorted.filter(
    (p, i) => i === 0 || p.x !== sorted[i - 1].x || p.y !== sorted[i - 1].y,
  );
  if (unique.length <= 1) return unique;
  const build = (seq) => {
    const hull = [];
    for (const p of seq) {
      while (hull.length >= 2 && cross(hull[hull.length - 2], hull[hull.length - 1], p) <= 0)
        hull.pop();
      hull.push(p);
    }
    return hull;
  };
  const lower = build(unique);
  const upper = build([...unique].reverse());
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

/** Mayor componente conexa (4-vecindad) de los píxeles que cumplen `isMember`. */
function largestComponent(lums, tw, th, isMember) {
  const visited = new Uint8Array(tw * th);
  let best = null;
  for (let start = 0; start < lums.length; start++) {
    if (visited[start] || !isMember(lums[start])) continue;
    const stack = [start];
    visited[start] = 1;
    const pts = [];
    while (stack.length) {
      const idx = stack.pop();
      const x = idx % tw;
      const y = Math.floor(idx / tw);
      pts.push({ x, y });
      const neighbours = [];
      if (x > 0) neighbours.push(idx - 1);
      if (x < tw - 1) neighbours.push(idx + 1);
      if (y > 0) neighbours.push(idx - tw);
      if (y < th - 1) neighbours.push(idx + tw);
      for (const n of neighbours) {
        if (!visited[n] && isMember(lums[n])) {
          visited[n] = 1;
          stack.push(n);
        }
      }
    }
    if (!best || pts.length > best.length) best = pts;
  }
  return best;
}

/**
 * ¿La componente llega al borde de la imagen de forma significativa?
 * Dos señales (la advertencia es informativa y no bloqueante):
 *  - corrida ≥5 % de un lado completa sobre el borde, o
 *  - una esquina candidata a ≤2 % del borde con la componente tocando ese
 *    lado (capta esquinas/barrido cortos, <5 %, p. ej. una esquina fuera del
 *    encuadre en un documento rotado).
 * El ruido puntual aislado (sin esquina candidata pegada) no dispara.
 */
function componentTouchesBorder(pts, tw, th, corners = []) {
  let left = 0;
  let right = 0;
  let top = 0;
  let bottom = 0;
  for (const p of pts) {
    if (p.x === 0) left++;
    if (p.x === tw - 1) right++;
    if (p.y === 0) top++;
    if (p.y === th - 1) bottom++;
  }
  const minVerticalRun = Math.max(3, Math.round(0.05 * th));
  const minHorizontalRun = Math.max(3, Math.round(0.05 * tw));
  const longRun =
    left >= minVerticalRun ||
    right >= minVerticalRun ||
    top >= minHorizontalRun ||
    bottom >= minHorizontalRun;
  if (longRun) return true;
  return corners.some(
    (c) =>
      (c.x <= 0.02 && left > 0) ||
      (c.x >= 0.98 && right > 0) ||
      (c.y <= 0.02 && top > 0) ||
      (c.y >= 0.98 && bottom > 0),
  );
}

/**
 * Intenta detectar el documento en una imagen { data(width*height*4 RGBA), width, height }.
 * Prueba dos polaridades: documento claro sobre fondo oscuro y documento
 * oscuro sobre fondo claro (la segunda solo si la primera no da un candidato
 * válido). Los límites conocidos son: iluminación muy irregular/sombras que
 * parten la componente Otsu y superficies brillantes u oscuras extensas
 * pueden generar sugerencias erróneas — por eso el resultado es solo una
 * sugerencia editable y existe el ajuste manual.
 * @returns {{ corners: Array<{x,y}>, clipped: boolean, polarity: 'bright'|'dark' }|null}
 *   `clipped: true` si el candidato toca el borde: el documento probablemente
 *   está cortado por el encuadre y no debe presentarse como detección completa.
 */
export function detectDocument(imageData, { maxSize = 220 } = {}) {
  const { data, width, height } = imageData;
  if (!data || !width || !height) return null;
  const scale = Math.min(1, maxSize / Math.max(width, height));
  const tw = Math.max(8, Math.round(width * scale));
  const th = Math.max(8, Math.round(height * scale));

  const lums = new Uint8Array(tw * th);
  for (let y = 0; y < th; y++) {
    for (let x = 0; x < tw; x++) {
      const sx = Math.min(width - 1, Math.floor(x / scale));
      const sy = Math.min(height - 1, Math.floor(y / scale));
      const p = (sy * width + sx) * 4;
      lums[y * tw + x] = Math.round(0.299 * data[p] + 0.587 * data[p + 1] + 0.114 * data[p + 2]);
    }
  }
  // Sin contraste no hay documento distinguible del fondo.
  let lumMin = 255;
  let lumMax = 0;
  for (const v of lums) {
    if (v < lumMin) lumMin = v;
    if (v > lumMax) lumMax = v;
  }
  if (lumMax - lumMin < 24) return null;

  const threshold = otsuThreshold(lums);

  const attempt = (isMember, polarity) => {
    const best = largestComponent(lums, tw, th, isMember);
    if (!best || best.length < 0.12 * tw * th) return null;

    const hull = convexHull(best);
    if (hull.length < 4) return null;
    // Las 4 esquinas del casco son las del documento; su etiquetado canónico
    // lo resuelve orderCorners (angular), no sumas/diferencias.
    const extreme = (fn) => hull.reduce((acc, p) => (fn(p, acc) ? p : acc), hull[0]);
    const candidateRefs = [
      extreme((p, a) => p.x + p.y < a.x + a.y),
      extreme((p, a) => p.x - p.y > a.x - a.y),
      extreme((p, a) => p.x + p.y > a.x + a.y),
      extreme((p, a) => p.x - p.y < a.x - a.y),
    ];
    if (new Set(candidateRefs).size !== 4) return null;

    let normalized;
    try {
      normalized = orderCorners(candidateRefs.map((p) => ({ x: p.x / tw, y: p.y / th })));
    } catch {
      return null;
    }
    const areaRatio = Math.abs(polygonArea(normalized));
    if (areaRatio < 0.12 || areaRatio > 0.98) return null;
    if (!validateCorners(normalized).valid) return null;
    return {
      corners: normalized,
      clipped: componentTouchesBorder(best, tw, th, normalized),
      polarity,
    };
  };

  return attempt((v) => v > threshold, 'bright') || attempt((v) => v <= threshold, 'dark') || null;
}

/**
 * Compatibilidad con la API anterior.
 * @returns {Array<{x,y}>|null} esquinas ordenadas normalizadas [TL,TR,BR,BL] o null.
 */
export function detectDocumentCorners(imageData, options) {
  const result = detectDocument(imageData, options);
  return result ? result.corners : null;
}
