# TASK-AR-009 — Preparación de publicación controlada de Atelier AR en producción

> Alcance: solo preparación e inspección. **Sin despliegue, sin cambios de código,
> backend, worker, Supabase, DNS ni variables de producción.** El único archivo creado
> por esta tarea es este informe. La desactivación del QR interno se describe como
> cambio mínimo propuesto (§6) y **no se ha aplicado**: requiere autorización expresa.

## 1. Estado Git inicial y final

- Raíz en `0670fb3`; submódulo frontend en `9938a8f` (`develop`) con **todo el trabajo AR aún
  sin commitear** (TASK-AR-001…006, intacto); backend limpio en `9b7305a`.
- Final: idéntico al inicial, salvo este informe. Sin commits, push ni despliegues.
- Validaciones locales ejecutadas: `npm test` **78/78**, `npm run lint` ✅,
  `npm run build` ✅ (chunks `ArPage`/`jsQR` diferidos), `npm run test:e2e` **2/2**.

## 2. Cómo se resuelve la URL del backend en producción

Precedencia en `src/services/api.js` (sin cambios):

1. `window.__APP_CONFIG__.apiUrl` — generado **en runtime** por
   `docker-entrypoint.d/40-runtime-config.sh` desde la variable `API_URL` del servicio.
   En Railway va vacía ⇒ mismo origen.
2. `VITE_API_URL` (solo fallback de build/desarrollo).
3. `http://localhost:3000` en dev local; si no, `''` (mismo origen).

Con `API_URL` vacía, nginx hace proxy inverso de `/upload`, `/documents` y `/chat/` al
`API_UPSTREAM` privado (`backend-api` de Railway). La misma imagen sirve para staging y
producción (ya existe el entorno `staging` vacío creado en TASK-AR-008): publicar Atelier
en producción **no requiere tocar variables ni backend**.

## 3. Endpoint de subida de Atelier y autenticación

- Atelier reutiliza el flujo móvil existente, sin endpoints nuevos:
  `DocumentScanner` → `onConfirm({file})` → `App.handleStartMobileProcessing` →
  `uploadMobileDocument` → **`POST /upload/mobile`** (mismo origen vía nginx), con polling a
  `GET /upload/status/:jobId`.
- **Autenticación: ninguna.** Inspección del backend (`src/routes/upload.ts`): la ruta solo
  aplica multer (memoria, ≤10 MB) y valida MIME (`image/jpeg|jpg|png|heic|heif`). No hay
  middleware de auth en las rutas y el frontend no tiene login/sesión/token en ninguna parte.
  Es el estado preexistente de toda la app (ADR-001 pendiente), no algo que introduzca AR.
- Con `QUEUE_ENABLED=true` (producción), el endpoint encola en BullMQ/Redis (202 + `jobId`);
  el worker ejecuta OCR + clasificación Gemini y persiste en Supabase: filas en `documents`,
  `document_analysis`, campos extraídos y derivaciones, más el objeto en el bucket de storage.

## 4. Viabilidad de publicar Atelier AR sin cambios de backend

**Sí, técnicamente.** Atelier no necesita nada nuevo del servidor: captura en el dispositivo,
homografía/filtros en el navegador y subida por el endpoint móvil ya existente. El frontend de
producción puede publicar el módulo AR tal cual (este es un build estático; la misma imagen
corre en staging/production). La publicación sigue el flujo normal del proyecto (commit en
`develop` → promoción → CD con aprobación), que **esta tarea no autoriza ni ejecuta**.

## 5. Riesgos de usar el backend de producción para las pruebas

Publicar en producción implica que los documentos **ficticios de prueba se procesan con datos
reales a su alrededor** y dejan huella real:

| Riesgo | Detalle |
|---|---|
| Contaminación de datos | Cada subida de prueba crea filas reales en `documents`/`document_analysis`/campos/derivación y un objeto en storage, visible en el historial global de cualquier visitante (la app no tiene usuarios separados). |
| Sin borrado por API | No existe endpoint `DELETE` de documentos en las rutas inspeccionadas: limpiar las pruebas exige borrado manual en Supabase (filas + objetos del bucket), con autorización separada. |
| Coste y cola | Cada prueba consume OCR/Gemini y un job en la cola de producción; una ráfaga puede retrasar documentos reales. |
| Chat | Los documentos de prueba pueden aparecer en listados/consultas del chatbot si coinciden con la pregunta. |
| Acceso cruzado preexistente | Sin autenticación, cualquier visitante puede listar/descargar documentos (y el storage usa URLs públicas). Publicar Atelier no empeora esto, pero la ventana de prueba añade datos visibles. |
| H2 | `GET /documents/:id` sigue sin auth. Desactivar el QR en la UI **no cierra el endpoint** (ya existía); solo evita exponer la funcionalidad a los probadores. |

**Confirmación del aislamiento pedida:** con el backend de producción **no hay aislamiento
posible** — no hay tenants, usuarios ni entornos de datos separados dentro de producción. La
aislamiento real existe solo en el entorno `staging` (vacío, creado en TASK-AR-008) con su
propio Supabase. Si aun así se prueba en producción, las mitigaciones mínimas son: documentos
100 % ficticios (sin datos personales ni IDs reales), pocos y con nombre reconocible
(p. ej. prefijo `TEST-AR-009`), en horario de baja actividad, y limpieza manual posterior en
Supabase (filas + objetos) autorizada expresamente.

## 6. Estado del lector QR interno y cambio mínimo necesario

**Hoy el QR interno está HABILITADO**: `ArPage` muestra la pestaña «AR·QR Card», monta
`QrScannerView` y resuelve UUIDs internos contra `GET /documents/:id`. No existe flag ni
variable para desactivarlo. Publicar así incumpliría la condición «no habilitar QR interno».

**Cambio mínimo propuesto (no aplicado; requiere autorización):** solo
`src/pages/ArPage.jsx` — retirar el botón de la pestaña QR y la rama `mode === 'qr'`
(idealmente también su import, para no construir el chunk de jsQR). `QrScannerView`,
`useQrScanner` y el rastreador quedan en el repo, inalcanzables pero intactos para reactivarlos
después. Atelier no se ve afectado: `DocumentScanner` es independiente (su propia cámara y la
subida móvil existente) y no comparte estado con el modo QR. Ajuste colateral necesario: el
e2e `e2e/ar-module.spec.js` espera la pestaña QR; habría que adaptarlo a «solo Atelier».
Las pruebas unitarias (78) no se tocan. Ni backend, ni variables, ni DNS cambian.

## 7. Comandos de despliegue (futuros, tras autorización expresa)

Siguiendo el flujo del proyecto (ninguno ejecutado):

```bash
# 1) Validación local (ya verde en esta tarea)
cd Gestor-Inteligente-de-Documentos-Frontend && npm test && npm run lint && npm run build && npm run test:e2e

# 2) Publicación de imagen y despliegue (CD por digest, tras commit/promoción autorizados)
bash scripts/verify-submodules.sh --env production
bash scripts/deploy-railway.sh production --method image
bash scripts/smoke.sh        # con FRONTEND_URL/BACKEND_URL de producción ya configuradas en CI
```

**Rollback:** redesplegar el digest anterior de la imagen `frontend` (mismo comando fijando el
digest previo, o desde el dashboard de Railway). Como no se toca backend ni variables, el
rollback es solo del frontend y no requiere migraciones.

## 8. Veredicto

**NO LISTO para publicar en el estado actual** — el QR interno está habilitado y no existe
forma de desactivarlo sin un cambio de código.
**LISTO PARA AUTORIZAR** el cambio mínimo del §6 (un archivo + ajuste del e2e) y, con él, una
prueba controlada de Atelier en producción usando exclusivamente documentos ficticios,
asumiendo las mitigaciones del §5. La alternativa con aislamiento real sigue siendo el entorno
`staging` ya creado (TASK-AR-008), pendiente de su Supabase propio y de Cloudflare Access.
**H2 permanece como bloqueo para habilitar el QR interno o para producción general.**
