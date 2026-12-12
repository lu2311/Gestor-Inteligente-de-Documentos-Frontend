# TASK-AR-008 — Preparación de infraestructura staging para AR (registro)

> Alcance ejecutado: solo preparación. **Sin commits, push, merges, despliegues,
> migraciones ni cambios en producción, backend o frontend.** Nota: la instrucción
> llegó truncada en la regla 5; se aplicó el alcance visible (preparar entorno y
> controles, sin desplegar) y las restricciones de `AGENTS.md`.

## 1. Estado Git inicial y final

- Raíz (`0670fb3`) y submódulos frontend (`9938a8f`, `develop`) / backend (`9b7305a`) con los
  mismos cambios preexistentes del usuario; el trabajo AR sigue **sin commitear** e intacto.
- Final: idéntico al inicial más este informe. Railway CLI no dejó archivos en el repo
  (su enlace vive en `~/.railway`). Backend limpio en todo momento.

## 2. Ejecutado en Railway (proyecto `HerramientasTicProyecto`)

| Acción | Resultado |
|---|---|
| Inspección de entornos | Solo existía `production` (los 5 servicios: n8n, Redis, backend-worker, Frontend, backend-api). Coincide con el pendiente documentado en `docs/ci-cd.md` §7. |
| **Crear entorno `staging`** (`railway environment new staging`) | ✅ Creado (id `6a388f8f-…`). **Sin `--duplicate`**: no se copiaron variables de producción. |
| Verificar variables de staging | ✅ Vacías: solo las automáticas `RAILWAY_*` inyectadas. Ningún servicio apunta por accidente a datos de producción. |
| Verificar despliegues en staging | ✅ Ninguno (`No deployments found` en Frontend y backend-api). Nada desplegado, conforme a la autorización. |
| Verificar producción intacta | ✅ `production` sigue listada; último deployment de Frontend: `SUCCESS` (2026-12-07), sin cambios por esta tarea. |

Los servicios se comparten entre entornos (variables y deployments son por entorno, según el
runbook); el entorno nuevo no altera los despliegues de producción.

## 3. GitHub Actions (environment `staging`)

Ya existía el environment `staging` en el repo. Variables (solo nombres) presentes:
`RAILWAY_DEPLOY_METHOD`, `RAILWAY_PROJECT_ID`, `SMOKE_CHAT_CHECK`, `SMOKE_EXPECT_DOCUMENTS`.

**Pendiente (valores aún no existen):**

- `BACKEND_URL` / `FRONTEND_URL`: se fijarán cuando existan los dominios de staging.
- Secreto `RAILWAY_TOKEN`: debe ser un token de proyecto **acotado al entorno staging**,
  creado por el usuario en Railway → Project Settings → Tokens. No se ha solicitado ni
  transmitido ningún token; el usuario lo cargará directamente en GitHub (environment staging).

## 4. Bloqueos que requieren acción del usuario en dashboard (sin credenciales aquí)

Estas piezas **no** se pudieron preparar desde este entorno (sin CLI/token de Supabase ni de
Cloudflare, y sin dominio definido). Ninguna implica desplegar código:

1. **Supabase de staging independiente.** Crear un proyecto Supabase nuevo (organización del
   usuario), con el esquema necesario y **solo un documento sintético** para el QR de pruebas.
   Precondición conocida: el repo no versiona `supabase/migrations`, así que crear el esquema
   puede requerir exportarlo desde el proyecto actual **sin datos**. Esta tarea no incluyó
   migraciones. Tras crearlo, cargar en Railway (entorno staging, servicios backend):
   `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `STORAGE_BUCKET` con valores de staging.
2. **Cloudflare Access.** Definir el dominio de prueba (p. ej. `staging.<dominio>`) con DNS en
   Cloudflare apuntando al dominio Railway del `Frontend` de staging, y crear la aplicación
   Self-hosted de Access con la allowlist de correos de probadores. Alternativa industrial:
   túnel de Cloudflare ya documentado en el proyecto sirve para acceso local, **no** sustituye
   a Access para un dominio estable. Decisión pendiente del usuario: qué dominio.
3. **Variables de staging en Railway** (con valores de staging, nunca de producción):
   - `Frontend`: `API_UPSTREAM` = `http://<RAILWAY_PRIVATE_DOMAIN de backend-api>:3000`,
     `API_URL` vacía, `JOB_TIMEOUT_MS`.
   - `backend-api`/`backend-worker`: `SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `STORAGE_BUCKET`,
     `REDIS_URL` (referencia al Redis de staging), `GEMINI_API_KEY` (clave acotada), `GEMINI_MODEL`,
     `QUEUE_ENABLED=true`, `FRONTEND_URL` (dominio staging), `NODE_ENV=production`,
     `SENTRY_ENVIRONMENT=staging` si hay Sentry.
4. **Dominios:** publicar dominio solo en `Frontend` de staging (tras Access) y **ninguno** en
   `backend-api` de staging — con H2 abierto, un backend público saltaría el control de acceso.

## 5. Seguridad: qué queda garantizado ya y qué no

- ✅ Staging vacío y sin variables: nada puede apuntar accidentalmente a producción desde él.
- ✅ Producción intacta y verificada.
- ⏳ El aislamiento real (datos sintéticos) depende del paso 4.1: hasta que staging use su
  propio Supabase, **no debe desplegarse nada** en el entorno.
- ⏳ El acceso restringido depende de 4.2 (Cloudflare Access + dominio). Sin eso, cualquier
  dominio Railway es público: no publicar el frontend de staging hasta tener Access.
- 🔴 **H2 sigue abierto** (`GET /documents/:id` sin auth): bloqueo para producción; en staging
  se mitiga con backend sin dominio público + datos sintéticos + Access delante.

## 6. Siguiente paso sugerido (requiere nueva autorización)

1. Usuario: crear Supabase de staging + documento sintético; decidir dominio y crear Access;
   cargar token `RAILWAY_TOKEN` (staging) en GitHub y variables de staging en Railway.
2. Autorizar commit del AR en `develop` → CI publica imagen → `scripts/deploy-railway.sh staging
   --method image` → `scripts/smoke.sh` → pruebas físicas según TASK-AR-007 §8.
