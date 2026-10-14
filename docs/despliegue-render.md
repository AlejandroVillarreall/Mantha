# Despliegue de Mantha en Render

Mantha se despliega como un **Web Service** de Node en Render usando el Blueprint `render.yaml` del repositorio.
La base de datos sigue en Supabase (no se crea nada en Render).

## Qué hace Render en cada despliegue
1. `npm ci --include=dev` — instala dependencias (y genera el cliente de Prisma).
2. `npm run render:build` — compila con Nest (`dist/`) y aplica las migraciones pendientes (`prisma migrate deploy`).
3. `npm start` — arranca `node dist/main` en el puerto que da Render (`PORT`).
4. Revisa `GET /health` (responde solo si la base de datos contesta) antes de mandarle tráfico.

Cada `git push` a `main` vuelve a desplegar solo.

## Paso a paso (la primera vez)

### 1. Crear la cuenta y conectar GitHub
1. Entra a **https://render.com** → **Get Started** → regístrate con **GitHub**.
2. Cuando pida acceso a los repositorios, autoriza el repositorio privado **Mantha**
   (o "All repositories"). Si ya tenías cuenta: Account Settings → GitHub → Configure.

### 2. Crear el servicio desde el Blueprint
1. En el Dashboard: **New +** → **Blueprint**.
2. Elige el repositorio **Mantha** (rama `main`). Render lee `render.yaml` y muestra el servicio **mantha**.
3. Te pide los valores secretos (`sync: false`). Cópialos de tu `.env` local (pégalos directo en Render, no en chats):

   | Variable | De dónde sale |
   |---|---|
   | `DATABASE_URL` | `.env` (Transaction pooler, puerto 6543, con `?pgbouncer=true`) |
   | `DIRECT_URL` | `.env` (Session pooler, puerto 5432) |
   | `ANTHROPIC_API_KEY` | `.env` |
   | `WHATSAPP_ACCESS_TOKEN` | `.env` (mejor el token permanente de usuario del sistema) — puede ir vacío |
   | `WHATSAPP_VERIFY_TOKEN` | `.env` — puede ir vacío |
   | `WHATSAPP_APP_SECRET` | `.env` — puede ir vacío |

   Las demás ya vienen en el Blueprint (`PANEL_SESION_SECRETO` lo genera Render al azar).
4. **Apply**. El primer despliegue tarda unos 3–5 minutos. En **Logs** debe verse
   `No pending migrations to apply.` y al final `Mantha escuchando en http://localhost:XXXX`.

### 3. Probar
Render da una dirección como `https://mantha.onrender.com` (si el nombre está ocupado, agrega letras al final;
la ves arriba en el servicio).

- `https://TU-URL/health` → `{"ok":true,...}`
- `https://TU-URL/chat` → chat de prueba
- `https://TU-URL/panel/crunchi-sushi` → panel de cocina (misma contraseña de siempre)

### 4. Conectar WhatsApp (cuando Meta desbloquee la cuenta)
developers.facebook.com → app **Mantha** → **WhatsApp** → **Configuración** → Webhook → **Editar**:
- URL: `https://TU-URL/webhook`
- Token de verificación: el mismo `WHATSAPP_VERIFY_TOKEN`

Ya no hace falta el túnel de cloudflared: la dirección de Render no cambia.
`URL_PUBLICA` no hay que ponerla: si está vacía, Mantha usa la dirección de Render.

## Plan gratuito: lo que hay que saber
- **Se duerme** tras 15 minutos sin visitas; la siguiente visita tarda ~1 minuto en despertar.
  Antes de una demo, abre `/health` y espera a que conteste.
- Para que no se duerma (y de paso Supabase no se pause por inactividad), se puede usar un monitor gratuito como
  **UptimeRobot** que visite `https://TU-URL/health` cada 5 minutos. El plan gratuito de Render da 750 horas al mes:
  alcanza para un servicio encendido todo el mes.
- Cuando el restaurante ya use Mantha de verdad, conviene el plan **Starter** (no se duerme).

## Cambios y mantenimiento
- **Variables:** servicio → **Environment** → editar → **Save Changes** (vuelve a desplegar).
- **Apagar el chat de prueba** cuando ya se use WhatsApp: `CHAT_PRUEBA_HABILITADO=false`.
- **Cambiar precios o datos del menú:** se editan en `menu-crunchi.json` y se corre `npm run db:seed` desde la
  computadora (apunta a la misma base de Supabase); no hace falta volver a desplegar.
- **Contraseña del panel:** `npm run panel:password -- crunchi-sushi <nueva>` desde la computadora.

## Si algo falla
- **El build falla en `prisma migrate deploy`:** revisa `DIRECT_URL` (puerto 5432, usuario `postgres.<ref>`, sin corchetes).
- **"Variables de entorno inválidas" en los logs:** falta o está mal escrita alguna variable; el mensaje dice cuál.
- **`/health` da error:** revisa `DATABASE_URL` (puerto 6543 con `?pgbouncer=true`) y que el proyecto de Supabase no esté pausado.
- **`prepared statement "s0" already exists`:** a `DATABASE_URL` le falta `?pgbouncer=true`.
