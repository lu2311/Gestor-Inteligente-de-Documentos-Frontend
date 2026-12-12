# TASK-AR-007 — Plan de despliegue controlado (staging) del módulo AR

> Estado: **propuesta. No se ha desplegado nada.** Requiere autorización expresa del usuario
> para cada paso externo (Railway, Cloudflare, Supabase, commits, despliegue).
> El frontend de **producción no se toca** en este plan.

## 1. Estado Git inicial y final

Verificado al inicio y al cierre de la inspección (solo este informe es nuevo):

- Raíz: `0670fb3 chore(submodules): sync backend and frontend with develop`, con cambios
  preexistentes del usuario (`.gitignore` modificado; `context/`, `references/`, `tasks/`,
  `docs/` locales sin versionar). Sin cambios atribuibles a esta tarea.
- Submódulo frontend (`Gestor-Inteligente-de-Documentos-Frontend`): `9938a8f` en `develop`, con
  **todo el trabajo AR sin commitear** (TASK-AR-001…006): `package.json`/`package-lock.json`,
  `src/App.jsx`, `src/App.css`, `src/components/AppHeader.jsx`, `src/services/api.js` modificados;
  nuevos `src/ar/`, `src/components/{ArCard,DocumentScanner,QrScannerView}.jsx`,
  `src/pages/ArPage.jsx`, `src/services/api.test.js`, `vitest.config.js`, `e2e/ar-module.spec.js`,
  `docs/`. **No se ha perdido ni sobrescrito nada.**
- Submódulo backend: limpio en `9b7305a`. Sin tocar.
- Esta tarea no ha hecho commits, push, merges ni despliegues, ni ha leído ningún `.env`.

## 2. Configuración de Railway encontrada (repo)

- Proyecto `HerramientasTIC` con dos **entornos** (`staging`, `production`), modelo ya presente
  en `infra/terraform/{main,variables}.tf` y en `.github/workflows/cd.yml`: al pasar CI en
  `develop` se despliega **staging**; producción requiere aprobación manual.
- Servicios por entorno (nombres del script `scripts/deploy-railway.sh`): `frontend`,
  `backend-api`, `backend-worker`, Redis y n8n. Despliegue por imagen inmutable desde GHCR
  (`scripts/deploy-railway.sh <staging|production> --method image`), con `verify-submodules.sh`
  y `smoke.sh` como puertas.
- Imagen frontend (su `Dockerfile`): build Vite + Nginx. La API se resuelve **en runtime**:
  `docker-entrypoint.d/40-runtime-config.sh` genera `config.js` (`window.__APP_CONFIG__`) desde
  `API_URL` (vacía = mismo origen) y sustituye `API_UPSTREAM` en `nginx.conf.template`.
  **La misma imagen sirve en staging y producción cambiando solo variables** — no hay rebuild
  por entorno y el frontend de staging *no* tiene por qué apuntar al backend de producción:
  basta fijar `API_UPSTREAM` al `backend-api` del entorno `staging`.
- Nginx hace proxy same-origin de `/documents`, `/upload` y `/chat/` al upstream privado.
  El navegador nunca necesita la URL pública del backend si `API_URL` queda vacía.
- La documentación del proyecto (`docs/ci-cd.md`, `docs/runbooks/railway.md`) ya prevé staging
  con Supabase separado «idealmente» y advierte de no reutilizar el token de producción en staging.
- **No verificado en vivo:** el estado real de servicios/dominios/variables en Railway (sin
  autorización para usar la CLI ni el dashboard en esta tarea). Todo lo anterior procede del repo.

## 3. Arquitectura propuesta para staging

```text
Tester (móvil) ──HTTPS──▶ Cloudflare Access (allowlist de correos de prueba)
                              │  dominio de prueba: staging.<dominio>
                              ▼
                    Railway · entorno "staging" · servicio "frontend"
                    (misma imagen inmutable que producción; Nginx)
                              │  API_UPSTREAM (red privada, sin dominio público)
                              ▼
                    Railway · entorno "staging" · servicio "backend-api"
                              ├──▶ Redis (staging) ──▶ backend-worker (staging)
                              └──▶ Supabase (proyecto staging, SOLO datos sintéticos)
```

Decisiones clave:

1. **Entorno `staging` separado dentro del mismo proyecto Railway.** Cero cambios en el entorno
   `production` y en su servicio `frontend`.
2. **`backend-api` de staging SIN dominio público**, accesible solo por red privada desde el
   `frontend` de staging. Si el backend tuviera URL pública, cualquiera podría llamar a
   `GET /documents/:id` sorteando el control de acceso del frontend (H2).
3. **Supabase de staging independiente y con documentos sintéticos únicamente** (p. ej. un
   documento de prueba cuyo QR se imprimirá para las pruebas físicas). El QR de prueba apunta a
   un ID sintético: aunque se filtre, no da acceso a documentos de usuarios reales.
   - Riesgo/precondición: el repo no versiona `supabase/migrations`; crear el esquema de staging
     puede requerir trabajo previo (exportar esquema del proyecto actual sin datos). Confirmar
     antes de desplegar si ya existe un proyecto Supabase de staging.
4. **Worker y Redis de staging** solo si las pruebas físicas incluyen el OCR completo del
   Atelier (subida móvil → cola → worker). Para probar cámara/captura/giro y QR bastan
   `frontend` + `backend-api`; el documento sintético se siembra directamente en Supabase.
5. **Ruta de entrega de la imagen:** el trabajo AR está **sin commitear**, y CD publica imágenes
   desde commits. La ruta recomendada es que el usuario autorice (en tarea separada) commitear
   el AR en `develop` del submódulo y promoverlo según el flujo del proyecto; CI generará la
   imagen y CD desplegará el entorno `staging` existente. Alternativa manual (`railway up` del
   árbol actual) desplegaría código no versionado: **desaconsejada**.

## 4. Controles de acceso

**Conclusión previa (obligada):** dentro de la propia app **no existe hoy una forma segura** de
restringir el acceso. Una ruta oculta, un botón deshabilitado o una variable `VITE_*` con un
«secreto» son inseguros: el bundle de React es público y cualquiera con la URL ve la clave y
puede llamar directamente a la API (agravado por H2). Por eso el control debe estar **en el
borde, fuera de la app**:

| Mecanismo | Eficacia | Observación |
|---|---|---|
| **Cloudflare Access** (`staging.<dominio>`, login por correo/IdP de probadores) | ✅ Recomendado | Autentica al tester antes de llegar a Railway; las llamadas API proxied viajan con esa identidad. Requiere dominio en Cloudflare (ya se usa Cloudflare Tunnel en local; Access es distinto y va sobre dominio propio). |
| Backend sin dominio público + frontend solo tras Access | ✅ Imprescindible | Sin esto, saltarse el frontend expone la API (H2). |
| Allowlist por IP en Cloudflare WAF | ⚠️ Débil para móviles | Las IP móviles cambian; inviable para probadores en campo. |
| Ruta oculta / flag en frontend / `VITE_*` secreto | ❌ Inseguro | No usar como protección; solo podría ser «obscuridad». |
| Contraseña básica en nginx de la imagen | ⚠️ Posible pero peor | Exige modificar la imagen que también va a producción; preferir Access. |

- **Kill switch:** retirar la aplicación de Cloudflare Access o el registro DNS deja staging
  inaccesible en minutos sin tocar Railway ni producción.
- **H2 permanece como bloqueo de producción** aunque staging esté protegido: en cuanto el QR
  funcione, cualquier ID válido resuelve sin auth en el backend público de producción. Por eso
  la prueba QR de staging usa **solo IDs sintéticos** y el backend de staging no es alcanzable
  fuera del proxy del frontend tras Access.

## 5. Variables requeridas (solo nombres; ningún valor en este documento)

Servicio `frontend` (staging):
`API_UPSTREAM`, `API_URL` (vacía), `JOB_TIMEOUT_MS`; opcional `DNS_RESOLVER` (Railway lo resuelve solo).

Servicio `backend-api` / `backend-worker` (staging, nombres ya usados por el código):
`SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `STORAGE_BUCKET`, `REDIS_URL` (referencia al Redis de
staging), `GEMINI_API_KEY`, `GEMINI_MODEL`, `QUEUE_ENABLED`, `NODE_ENV`, `FRONTEND_URL`
(dominio de staging), y si aplica `SENTRY_DSN` con `SENTRY_ENVIRONMENT=staging` (nunca el DSN de
producción mezclado sin etiquetar), `SENTRY_RELEASE`.

GitHub Actions (environment `staging`, secreto acotado a ese entorno):
`RAILWAY_TOKEN`, `RAILWAY_PROJECT_ID`, `BACKEND_URL`, `FRONTEND_URL`, `SMOKE_CHAT_CHECK`,
`RAILWAY_DEPLOY_METHOD`, `SMOKE_EXPECT_DOCUMENTS` (solo si staging tiene documentos sembrados).

Regla: ningún secreto en Terraform versionado (`service_variables` va por `TF_VAR_*`/tfvars
ignorado, según `variables.tf`); ningún token reutilizado desde producción para staging.

## 6. Comandos exactos de build y validación (locales, ya ejecutados)

```bash
cd Gestor-Inteligente-de-Documentos-Frontend
npm test          # 78/78 (4 ficheros)
npm run lint      # sin errores
npm run build     # chunks ArPage/jsQR diferidos fuera del bundle inicial
npm run test:e2e  # 2/2 (subida existente + acceso al módulo AR)
```

## 7. Procedimiento de despliegue propuesto (pendiente de autorización paso a paso)

1. Usuario autoriza commitear el trabajo AR en el submódulo frontend (`develop`) y promoverlo
   según el flujo del proyecto; el árbol actual queda intacto hasta ese momento.
2. Crear/verificar en Railway (entorno `staging`, **sin tocar `production`**): servicios
   `frontend`, `backend-api`, (opcional `backend-worker` + Redis), **sin dominio público en el
   backend**, variables de la §5, y Supabase de staging con el documento sintético sembrado.
3. CI de `develop` publica la imagen GHCR; despliegue de staging:
   ```bash
   bash scripts/verify-submodules.sh --env staging
   bash scripts/deploy-railway.sh staging --method image
   bash scripts/smoke.sh   # con FRONTEND_URL/BACKEND_URL del entorno staging
   ```
4. Publicar `staging.<dominio>` tras Cloudflare Access con la allowlist de probadores;
   verificar que sin sesión el acceso devuelve el login de Access y que la API no responde
   fuera del proxy autenticado.
5. **Rollback:** (a) instantáneo — retirar Access/DNS; (b) redesplegar el digest anterior de la
   imagen de staging con el mismo comando `--method image` fijando el digest previo;
   (c) producción no se ve afectada en ningún caso (entornos separados, imagen inmutable).

## 8. Pruebas físicas previstas sobre staging

1. Android Chrome + iOS Safari: permiso de cámara (HTTPS vía Access), cambio frontal/trasera,
   limpieza de cámara al salir y al alternar Atelier↔QR.
2. Atelier: documento inclinado antihorario (−5°/−45°) → preview girada → botón de giro →
   confirmar y comprobar que el texto del servidor sale legible; documento que toca el borde →
   advertencia «cortado».
3. QR sintético válido (respuesta lenta), inexistente (404 → mensaje + reintento), corte de red
   con reintento sin retirar el QR, y conmutación rápida A→B→A entre dos QR sintéticos.
4. Flujo móvil completo existente (subida → procesamiento → resultado) en staging.

## 9. Riesgos que continúan abiertos

- **H2 (bloqueo de producción):** `GET /documents/:id` sin autenticación/autorización; ADR-001
  sin implementar. El QR de cualquier documento real es una credencial portadora.
- Sin-versionar el esquema Supabase: levantar staging puede requerir trabajo de schema previo.
- El detector ligero (sin OpenCV) sigue con límites ante sombras/fondos complejos; sin tests
  React/DOM ni verificación en dispositivo hasta esta fase.
- Coste/tiempo de servicios staging ociosos en Railway; apagar o escalar a cero tras la prueba.

## 10. Resultado de la validación local (Fase 4, ejecutada en esta tarea)

`npm test` **78/78** · `npm run lint` ✅ · `npm run build` ✅ · `npm run test:e2e` **2/2**.
Sin cambios de código necesarios. Estado Git final: idéntico al inicial salvo este informe.
