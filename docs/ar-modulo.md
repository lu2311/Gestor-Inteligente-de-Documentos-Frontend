# Módulo AR — Atelier AR y AR·QR Card (TASK-AR-001)

## Qué es

Vista adicional de la SPA del frontend (botón **«Cámara AR»** en la cabecera),
con dos modos:

- **Atelier AR — Documento:** captura una foto, sugiere las 4 esquinas del
  documento (detección ligera propia en el navegador), permite arrastrarlas
  manualmente, endereza con una **homografía proyectiva real**, aplica un
  filtro documental y envía el resultado por el flujo móvil ya existente
  (`POST /upload/mobile`, OCR + IA en el servidor).
- **AR·QR Card:** lee códigos QR con jsQR en local (frames reducidos a
  640 px, ~12 fps, sin enviar vídeo al servidor) y muestra una tarjeta
  superpuesta al código con el resultado validado.

Es un **overlay de cámara 2D** (DOM/canvas anclado a la imagen), no WebXR
espacial. No se ha simulado AR 3D.

## Arquitectura

```
App.jsx (view 'ar', React.lazy → chunk ArPage)
 └─ pages/ArPage.jsx
     ├─ components/DocumentScanner.jsx   (usa data/useCamera.js existente)
     │    └─ ar/documentGeometry.js      homografía, filtros, detección
     └─ components/QrScannerView.jsx
          ├─ ar/useQrScanner.js          bucle jsQR + overlay suavizado
          ├─ ar/qrContent.js             parser/validador puro
          └─ components/ArCard.jsx       tarjeta de resultado
```

Al confirmar un documento en Atelier, `App.jsx` reutiliza
`handleStartMobileProcessing` (el mismo handler del botón de cámara de
Subir), que sube el JPEG a `/upload/mobile`, espera el job y abre Resultados
con los campos clasificados y el resumen actuales. **El backend no devuelve
el texto OCR crudo y esta tarea no lo ha modificado.**

## Homografía (verificación matemática)

`computeHomography(src, dst)` resuelve el sistema lineal 8×8 de una
proyectividad 3×3 (h₂₂ = 1) con eliminación de Gauss y pivoteo parcial:
lleva **exactamente** cada esquina origen a su destino. El enderezado usa la
homografía inversa (rectángulo destino → cuadrilátero fuente) y, para cada
píxel destino, muestrea la fuente con interpolación bilineal.

> La interpolación bilineal **no** es la homografía: es solo el método de
> muestreo una vez conocida la coordenada fuente. Los tests
> (`src/ar/documentGeometry.test.js`) verifican: esquinas exactas en ambos
> sentidos, reducción a afín (h₂₀ = h₂₁ = 0) para rectángulos alineados,
> diferencia real frente al promedio aritmético en perspectiva genuina, y
> rechazo de configuraciones degeneradas/colineales.

Las esquinas se **ordenan** como TL/TR/BR/BL (`orderCorners`: ordenación
angular alrededor del centroide —sentido horario en pantalla— rotada para
empezar en la esquina superior-izquierda de la banda superior, válida para
documentos rotados y cubierta por tests a 0°/30°/45°/50°/60°/80°) y se
**validan** (`validateCorners`: convexidad estricta, **orientación canónica
CW obligatoria** —una orientación CCW se rechaza porque produciría una
imagen reflejada—, separación mínima, área mínima, dentro de la imagen).
Se pueden corregir arrastrando los marcadores (mouse y táctil). Si la
detección ligera no es fiable devuelve `null` y se parte de un inset por
defecto con ajuste manual.

## Detección automática (sin OpenCV.js en v1)

Detección propia sobre la **foto ya capturada** (nunca sobre el stream):
miniatura ≤220 px → escala de grises → umbral de Otsu → mayor componente
conexa (primero clara sobre fondo oscuro; si no hay candidato válido, oscura
sobre fondo claro) → casco convexo → 4 esquinas → `orderCorners`. Si el
contraste es bajo o el área no es plausible, devuelve `null` (fallback
manual). OpenCV.js quedó fuera por tamaño (~2–8 MB WASM), riesgo en iOS y
de build; puede sustituir esta función en una tarea futura sin tocar el
resto.

**Documento cortado (M3):** si la componente candidata recorre el borde de
la imagen en una franja significativa, la detección se marca `clipped` y la
UI muestra una advertencia («parece cortado por el borde… repite la captura
o ajusta manualmente») en lugar de presentarla como detección completa; el
ajuste manual sigue disponible. El ruido puntual en el borde no dispara la
advertencia.

Límites conocidos del detector: iluminación muy irregular o sombras que
parten la componente de Otsu, y superficies brillantes/oscuras extensas,
pueden degradar o falsear la sugerencia (siempre editable). No se ha
sustituido el detector por estas limitaciones.

**Orientación legible (TASK-AR-005):** `orderCorners` usa una convención
canónica *de pantalla* (nunca refleja). Para documentos con inclinación
antihoraria —desde ~−2° en paisaje— esa convención puede empezar en otra
esquina física y la salida sale girada 90°. La UI de edición ofrece botones
«Giro de salida ±90°» (`rotateCornerOrder`): desplazan cíclicamente la
asignación de esquinas al enderezar (con ancho/alto de salida intercambiados
cuando toca), sin mover las coordenadas editables ni perder calidad (el warp
siempre parte del canvas fuente). El giro se aplica al confirmar/OCR.

**Resolución QR (TASK-AR-005):** el rastreador reactiva consultas en vuelo al
volver a un QR (A→B→A sin duplicar), cachea éxitos en una LRU acotada
(`maxSettled = 20`) y `getDocumentById` propaga `error.status`: la tarjeta
distingue no encontrado (404), sesión no autorizada (401), acceso denegado
(403) y error temporal (red/otros), con botón «Reintentar consulta» que no
exige retirar el QR de la cámara (sin reintentos automáticos por frame).

## Dependencias

| Dependencia | Tipo | Justificación |
|---|---|---|
| `jsqr` 1.4.0 | producción (única nueva) | Lectura QR en local; se carga con `import()` dinámico solo al abrir AR·QR. Chunk separado en el build (~131 KB, ~48 KB gzip). |
| `vitest` 2.1.x | dev | Runner de tests unitarios (el frontend no tenía). Script `npm test`. |

Sin Three.js (el catálogo 3D de la referencia Atelier no aplica a
documentos), sin Tesseract.js en el navegador (el OCR ya existe en el
backend), sin WebXR (Safari iOS no lo soporta en la práctica) y sin el
generador de QR de prueba de la referencia (se omitió en v1 por decisión
aprobada).

## QR internos: formato inequívoco

Un QR solo se considera «documento de esta aplicación» en estos dos formatos
exactos, con UUID validado antes de cualquier consulta:

```
GID-DOC:<uuid>                                        (forma corta)
{"type":"gestor-documento","documentId":"<uuid>"}     (forma JSON)
```

- Un UUID desnudo es **texto**: sin prefijo no se consulta el backend.
- El UUID se valida con expresión estricta y se normaliza a minúsculas;
  los `GID-DOC:` con identificador inválido se rechazan sin consultar.
- La resolución usa el endpoint existente `GET /documents/:id`
  (`api.js: getDocumentById`); 404 se muestra como «no encontrado» sin
  filtrar información adicional.

Resto de contenidos: URL **solo `https:`** (sin credenciales incrustadas),
vCard como contacto de solo lectura, texto libre como texto. Esquemas
`javascript:`, `data:`, `file:`, `intent:`, `http:`, etc. se rechazan.
**Ningún enlace se abre automáticamente**: las URL externas muestran el
dominio y un botón explícito «Abrir enlace» (`target=_blank`,
`rel=noopener noreferrer`) que el usuario debe pulsar.

Para generar un QR interno de prueba puedes usar cualquier generador QR
externo con el contenido literal `GID-DOC:<uuid-de-un-documento-existente>`.

## Seguridad y rendimiento

- Cámara solo en contexto seguro (HTTPS o localhost); los estados de
  permiso/contexto inseguro/no encontrado reutilizan los mensajes de
  `useCamera`. Los tracks se liberan al salir del módulo (limpieza del hook
  y al desmontar las vistas).
- Nada se sube hasta pulsar «Usar este documento»; la imagen exportada es
  un JPEG ≤1600 px en su lado mayor. El QR se analiza sobre frames de
  640 px en el dispositivo: **no se transmiten frames al servidor**.
- No se registra contenido de imágenes ni de QR.

## Limitación: autenticación (ADR-001)

La autenticación y el aislamiento multiusuario del ADR-001 **aún no están
implementados** (sin login ni middleware en backend). Este módulo no añade
bypasses ni rutas públicas nuevas: reutiliza los endpoints actuales tal
cual y heredará el aislamiento cuando el ADR-001 se implemente. Hasta
entonces, cualquier usuario con acceso a la app ve los mismos documentos.

## Sin cambios de infraestructura

No se modificaron backend, `nginx.conf.template`, `Dockerfile`, variables
de entorno ni Railway. No hay endpoints nuevos ni variables nuevas: el
build de producción genera los chunks `ArPage`/`jsQR` que Nginx sirve como
assets estáticos; el acceso a cámara en producción requiere el HTTPS que
Railway ya termina (y, en local, localhost).

## Pruebas realizadas (reales)

- `npm test` — unitarios de geometría/homografía/detección sintética
  (incl. barrido −80°…80° paisaje/retrato y `rotateCornerOrder`), parser QR,
  resolución QR (retardo >80 ms, frames repetidos y A→B→A de TASK-AR-005) y
  propagación de `error.status` en la API.
- `npm run lint` — sin errores.
- `npm run build` — correcto; chunks diferidos fuera del bundle inicial.
- `npm run test:e2e` — e2e existente verde + acceso al módulo AR desde la
  cabecera (`e2e/ar-module.spec.js`).

**No verificado automáticamente:** cámara real, detección con documentos
reales y lectura QR con cámaras físicas (imposible en el entorno de
desarrollo sin dispositivos). Ver instrucciones abajo.

## Cómo probar

### En un teléfono Android

1. Despliega o sirve el frontend por **HTTPS** (la cámara exige contexto
   seguro; en la LAN doméstica usa el túnel/dominio habitual, no IP en
   claro salvo localhost).
2. Abre la app en Chrome Android → botón **«Cámara AR»**.
3. **Atelier AR:** concede el permiso de cámara, encuadra un documento,
   captura, arrastra las esquinas si la detección falló, elige filtro,
   revisa la vista previa y pulsa «Usar este documento». Debe llegar a
   Resultados con campos/resumen como el flujo de cámara actual.
4. **AR·QR Card:** apunta a un QR (prueba con texto, una URL https, una URL
   `javascript:` —debe rechazarse—, y un `GID-DOC:<uuid>` de un documento
   existente —debe mostrar su tarjeta y abrirlo solo al pulsar el botón).

### En escritorio

- `npm run dev` y abre `http://localhost:5173` (contexto seguro en
  localhost). Para simular cámara: `chrome://flags/#use-fake-device-for-media-stream`
  y `#use-fake-ui-for-media-stream` (provee un patrón animado, útil para
  ver estados y que la UI no se rompe; no sustituye la prueba real).
- Verifica también iOS Safari si tienes acceso: la detección ligera y el
  arrastre táctil están pensados para móvil, pero la cámara real en iPhone
  queda pendiente de validación manual.

## Despliegue (Railway)

Sin cambios: el mismo servicio de frontend construye la imagen igual que
hoy (`npm run build` + Nginx). Los assets nuevos son estáticos y el chunk
de AR se descarga solo al entrar al módulo. No requiere variables nuevas ni
servicios adicionales. No se ha realizado ningún despliegue en esta tarea.
