# Mantha — guía para Claude

> "Mantha, la que escucha tus pedidos". Sistema de pedidos por WhatsApp con IA para restaurantes.

- **Responder siempre en español** (mexicano).
- La especificación completa está en `prompt-mantha.md`: léela antes de empezar una fase nueva.
- Se trabaja **por fases**. Al terminar cada una: detenerse, explicar cómo probarla, esperar la confirmación del usuario,
  y hacer commit + push a GitHub.

## Producto
- SaaS **multi-restaurante** desde el inicio: todo cuelga de un `Restaurante`. El nombre "Mantha" se usa en el proyecto
  y en los textos del sistema; **Crunchi Sushi** (Culiacán) es solo el primer restaurante cargado en la base de datos.
- Nada específico de un restaurante va fijo en el código (nombre, costo de envío, horario, mensaje de OlaClick…):
  todo sale de la base de datos.

## Stack
- NestJS 11 + TypeScript estricto (`noUncheckedIndexedAccess` activado).
- Prisma 6 + PostgreSQL en Supabase:
  - `DATABASE_URL` = Transaction pooler, puerto 6543, con `?pgbouncer=true` (la usa la app).
  - `DIRECT_URL` = Session pooler, puerto 5432 (la usan las migraciones).
- Zod para validar variables de entorno (`src/config/env.ts`), el JSON del menú y, en la fase 2, los argumentos de las herramientas.
- Fases siguientes: `@anthropic-ai/sdk` con el modelo `claude-haiku-5-5` y tool use; WhatsApp Cloud API (Graph API) **sin Twilio**;
  `@nestjs/serve-static` para `/chat` y `/panel/:slug`; despliegue en Render (puerto desde `process.env.PORT`).

## Reglas clave (de prompt-mantha.md)
- **Claude NUNCA calcula precios ni inventa productos.** Solo decide qué herramienta llamar. El código busca los productos
  con coincidencia aproximada, valida los extras y calcula subtotal, envío y total.
- Herramientas: `mostrar_categorias`, `enviar_menu_completo`, `mostrar_productos`, `agregar_producto`, `quitar_producto`, `editar_producto`, `ver_carrito`,
  `preguntar_con_botones`, `guardar_datos_cliente`, `enviar_datos_bancarios`, `confirmar_pedido`, `hablar_con_persona`.
- Datos bancarios: los manda el código (nunca Claude) desde `restaurantes.datos_transferencia` (JSON del menú → `"transferencia"`).
- Respuestas interactivas (`Respuesta` = texto | botones | lista) con los límites de WhatsApp (`LIMITES` en `src/nucleo/tipos.ts`).
  Los toques de navegación del menú (`menu:N`, `cat:<nombre>:N`) los resuelve el código sin llamar a Claude.
- Núcleo independiente del canal: `procesarMensaje(restauranteId, clienteId, mensaje)`. Lo usan igual el chat de prueba y WhatsApp.
- Hay que preguntar **cada grupo de opciones obligatorio** antes de agregar un producto al carrito.
- Extras: si el producto tiene extras permitidos, se ofrecen solo esos; si no, y es un rollo, todos los extras para rollos.
- Envío: viene de `costo_envio_default` (es de $50) y "puede variar según tu zona". Se muestra como línea aparte.
- Por ahora solo atiende la sucursal **Plaza Tec** (10:00–23:00, zona `America/Mazatlan`). Fuera de horario no toma pedidos.
  Mientras haya una sola sucursal activa, no se pregunta sucursal.
- El aviso a la flotilla de reparto se manda desde el panel con un enlace `wa.me/?text=` (no se usan grupos de WhatsApp desde la API).
  El módulo de entregas debe quedar aislado.

## Estructura actual
```
prisma/schema.prisma       Esquema completo (incluye tablas de fases 2–4)
prisma/seed.ts             Seed idempotente desde menu-crunchi.json
prisma/migrations/         Migración inicial (20261012000000_init)
src/config/env.ts          Validación de variables de entorno
src/prisma/                PrismaService global
src/restaurantes/          GET /api/restaurantes, /api/restaurantes/:slug
src/menu/                  GET /api/restaurantes/:slug/menu, /menu/pdf (pdfkit, menu-pdf.ts) y /menu/por-confirmar
src/common/                password.ts (scrypt), horario.ts (parseo y abierto/cerrado), dinero.ts (centavos), busqueda.ts (coincidencia aproximada)
src/nucleo/                NucleoService.procesarMensaje(restauranteId, clienteId, mensaje, canal) — independiente del canal
src/ia/                    IaService (loop de tool use con Claude), herramientas.service.ts (herramientas + Zod), prompt.ts
src/conversaciones/        estado.ts (carrito/datos/historial validados con Zod), guardar/reiniciar conversación
src/pedidos/               resumen.ts (TODO el cálculo de dinero), PedidosService.crear (folio en transacción), comanda.ts (vista de cocina)
src/entregas/              costo de envío, ubicación, destino, mensaje y link wa.me para la flotilla (aislado)
src/pagos/                 PagosService: datos bancarios (texto) y comprobantes de transferencia (tabla comprobantes_pago, bytes)
src/chat-prueba/           POST /api/chat-prueba/:slug/mensaje y /reiniciar, GET /comandas y /pendientes (avisos del panel)
src/notificaciones/        Avisos al cliente por su canal (chat de prueba: bandeja en memoria; WhatsApp: Cloud API)
src/panel/                 Panel de cocina: página /panel/:slug, API /api/panel/:slug (sesión HMAC en cookie, guard)
src/whatsapp/              Webhook GET/POST /webhook (firma, dedupe, 200 inmediato) y WhatsappApiService (Respuesta → Graph API)
prisma/configurar-whatsapp.ts     npm run whatsapp:numero -- <slug> <phone_number_id> [número visible]
prisma/cambiar-password-panel.ts  npm run panel:password -- <slug> <nueva>
render.yaml                Blueprint de Render (fase 5)
docs/                      despliegue-render.md, impresora-de-tickets.md
public/chat/index.html     Chat web estilo WhatsApp servido en /chat
public/panel/index.html    Panel de cocina
```

## Comandos
```
npm run start:dev          # app en http://localhost:3000
npm run db:migrate:deploy  # aplicar migraciones
npm run db:seed            # cargar/actualizar el menú (se puede repetir sin duplicar)
npm run panel:password -- crunchi-sushi <nueva>   # cambiar la contraseña del panel
npm run typecheck
npm run build
```
Para un cambio de esquema: editar `schema.prisma` y correr `npx prisma migrate dev --name <nombre>`.

## Estado

### ✅ Fase 1 — terminada y probada con Supabase real (12/10/2026)
- Proyecto NestJS, esquema Prisma y migración aplicada en Supabase (región us-west-2).
- Seed: 1 restaurante, 3 sucursales (solo Plaza Tec activa), 17 categorías, 170 productos, 8 grupos de opciones
  (24 opciones), 8 extras.
- El seed es idempotente: hace upsert y lo que ya no está en el JSON se marca como inactivo (no se borra).
- La contraseña del panel se guarda con hash scrypt y solo se pone al crear el restaurante (`PANEL_PASSWORD_INICIAL`).
- Qué categorías son de rollos (`es_rollo`) está en `CATEGORIAS_ROLLO_POR_DEFECTO` en el seed, o se indica con
  `"es_rollo"` en el JSON. El extra "Empanizado extra (rollos naturales)" solo aplica a la categoría Naturales.
- Repositorio privado: https://github.com/AlejandroVillarreall/Mantha (rama `main`).

### ✅ Fase 2 — terminada y probada con Claude real (12/10/2026)
- Herramientas probadas directamente contra Supabase (sin Claude): cálculos, opciones obligatorias, extras, faltantes.
- Decisiones: el menú, el resumen y la confirmación los arma el código y se envían directo al cliente (Claude no los reescribe);
  confirmar_pedido exige que el cliente haya visto el resumen final (firma del resumen en datosCliente.firmaResumen).
- La ubicación la guarda el código (no Claude). Historial: solo texto, últimos 20 mensajes. Fuera de horario responde sin llamar a Claude.
- `hablar_con_persona` deja la conversación en `esperando_persona`: Mantha calla 1 h (o hasta reiniciar).
- Variables nuevas: `ANTHROPIC_EFFORT`, `CHAT_PRUEBA_HABILITADO` (apagar en producción), `MANTHA_IGNORAR_HORARIO`.
- `@nestjs/serve-static` va en la v5 (la v12 pide Nest 12).
- Botones y listas (formato de WhatsApp) en el menú, las opciones obligatorias y la confirmación; `editar_producto` para cambiar
  opciones o notas ("sin pepino"); vista de la comanda en el chat de prueba. Si una herramienta ya le mandó algo interactivo al
  cliente (`fin_del_turno`) y nada falló, el turno termina sin volver a llamar a Claude.
- Menú completo: si el restaurante tiene tienda en línea (`fuente_menu`, p. ej. OlaClick con fotos) se manda ese link;
  si no, el menú en PDF generado desde la BD con pdfkit (siempre con precios vigentes); respuesta tipo `documento` con ruta relativa
  (en la fase 4 hay que anteponer el dominio público para que WhatsApp lo descargue).
- Grupo de opciones "Alga" (con/sin) asignado por categoría en el JSON (`"grupos"` a nivel categoría; el seed lo aplica a cada producto).

### ✅ Fase 3 — terminada y probada por el usuario (12/10/2026)
- `/panel/:slug`: contraseña del restaurante (scrypt) → cookie HttpOnly con sesión firmada (HMAC, 16 h; `PANEL_SESION_SECRETO`).
  5 intentos fallidos bloquean 5 min. Cambiar la contraseña invalida las sesiones.
- Pedidos en curso y terminados (12 h), auto-refresco cada 5 s, sonido con Web Audio (requiere un clic para activarse).
- Estados: avanzar, cancelar, reabrir. Al AVANZAR a en_preparacion / listo_o_en_camino se avisa al cliente (NotificacionesService).
- Editar envío (solo domicilio y en curso): recalcula total y cambio; si el billete ya no alcanza, cambio = null y se avisa.
- Flotilla: texto armado en EntregasService.mensajeFlotilla + link wa.me/?text=, botón Copiar; marca enviadoAFlotillaAt.
- Los avisos se agregan al historial de la conversación para que Claude sepa qué se le dijo al cliente.
- Probado contra Supabase con el pedido #4 (de prueba, quedó como entregado).

### 🟡 Fase 4 — WhatsApp Cloud API: implementada, falta la prueba real (bloqueo de la cuenta de Meta) (13/10/2026)
**Hecho y comprobado:**
- `src/whatsapp/`: `GET /webhook` (verificación) y `POST /webhook` (firma `X-Hub-Signature-256` sobre rawBody con
  `WHATSAPP_APP_SECRET`, 200 inmediato, proceso en segundo plano). Restaurante por `phone_number_id`; dedupe con `MensajeProcesado`
  (se borran a los 3 días). Entrantes: texto, ubicación, `button_reply`/`list_reply`; audio/imagen/sticker → Claude pide que lo escriban.
- `WhatsappApiService` (módulo aparte, lo usan el webhook y `NotificacionesService`): Respuesta → Graph API (texto, botones, lista,
  documento con `URL_PUBLICA`, `location_request_message`). Marca leído + "escribiendo…". Celulares MX `521…` se envían a `52…`.
- Respuesta nueva `pedir_ubicacion`: la manda el código cuando `guardar_datos_cliente` pone tipo_entrega=domicilio (en /chat: botón 📍).
- Los estados `failed` del webhook se registran en la terminal con su código de error.
- Probado en vivo: verificación del webhook ✅, botón "Probar" de Meta ✅, el "hola" real llega y Claude responde ✅,
  Meta acepta el envío (200) ✅, pero **no se entrega: error 131031 "Business Account locked"**.
- Ya se hizo: `npm run whatsapp:numero -- crunchi-sushi 1315391678331182`, `cloudflared` instalado (winget),
  y se suscribió la app a la WABA (`POST /2281634245929034/subscribed_apps`; sin eso no llegaban los mensajes reales).

**Datos de Meta (no son secretos):** app "Mantha" 1105716078501670 · WABA 2281634245929034 · phone_number_id 1315391678331182
(número de prueba +1 555-659-2927) · negocio 1600069411611755. Celular de prueba del usuario registrado en "Para".

**Segunda prueba (13/10/2026, noche) — se guardó como versión `v0.1`:**
- Token temporal nuevo (caduca 14/10/2026). 131000 ya no aparece (datos del negocio completos).
- Se volvió a probar todo: túnel → webhook verificado ✅, "Probar" de Meta ✅ (llega con phone_number_id falso 123456123),
  el "hola" real llega y Claude responde ✅.
- Salió 131030 "Recipient phone number not in allowed list": se arregló volviendo a dar de alta el celular en "Para".
- Sigue **131031 Business Account locked**. `health_status`: WABA BLOCKED por **141006 (método de pago)** aunque el usuario dice que
  ya agregó la tarjeta; negocio LIMITED por 141010 (verificación `pending_submission`). Desde el código ya no hay nada que hacer.
- Sospecha: la tarjeta quedó en otra cuenta (anuncios u otro negocio) o Meta tarda en actualizar. Revisar en WhatsApp Manager →
  cuenta "Test WhatsApp Business Account" → Método de pago.

**Para retomar WhatsApp:**
1. Destrabar la cuenta en Meta (según `health_status` de la WABA):
   - 141006: método de pago en la WABA correcta (WhatsApp Manager → Facturación / Método de pago).
   - 141010: verificación del negocio — solo si sigue bloqueado después de lo anterior.
   Revisar con: `GET /v23.0/2281634245929034?fields=health_status` (con el token del .env, sin mostrarlo) hasta ver `AVAILABLE`.
2. Token: mejor uno permanente de un usuario del sistema (Configuración del negocio → Usuarios del sistema), con
   `whatsapp_business_messaging` y `whatsapp_business_management`.
3. Abrir el túnel (`"/c/Program Files (x86)/cloudflared/cloudflared.exe" tunnel --url http://localhost:3000`): la URL cambia,
   hay que actualizar `URL_PUBLICA` en `.env` **y** la URL del webhook en Meta (WhatsApp → Configuración).
4. `npm run start:dev` y probar el recorrido completo desde el celular (menú, opciones, ubicación, PDF, confirmar, panel → avisos).
5. Al terminar: `MANTHA_IGNORAR_HORARIO=false` en `.env`. Luego commit "Fase 4 probada" y pasar a la Fase 5.
- Ojo: si el usuario tiene el `.env` abierto en su editor y guarda, se pierden los cambios hechos desde fuera (ya pasó).
  Al revés también: si pega algo en el `.env` y no guarda (Ctrl+S), la app sigue con lo viejo (ya pasó con el token).
- Un mensaje real que llega y se procesa bien no deja rastro en el log (solo errores y el `DEBUG [IaService]` de Claude);
  para confirmar que llegó, ver la tabla `MensajeProcesado`.

**Después:** Fase 5 (Render). Idea pendiente que se le ofreció al usuario: pruebas automáticas de cálculos de dinero y carrito.

### ✅ Mejoras para la demo — probadas por el usuario (14/10/2026)
- **Pago por transferencia:** al elegir transferencia, el código manda los datos bancarios (demo: BanCoppel, "Crunchi Sushi",
  cuenta 2343323, CLABE 137730000023433231 — **inventados, POR CONFIRMAR**) y pide el comprobante; al confirmar, repite el total a transferir.
- **Comprobante:** mensaje nuevo `archivo` (foto JPEG/PNG/WebP o PDF, máx. 5 MB, base64). Se guarda en `comprobantes_pago`; si ya hay
  pedido por transferencia (24 h) se liga y el código contesta sin Claude; si llega antes de confirmar, se liga al crear el pedido.
  Chat: botón 📎 (reduce la foto a 1600 px). WhatsApp: `image`/`document` se descargan con la Graph API. Panel: "🧾 Ver comprobante"
  o "⏳ Esperando comprobante"; comanda y mensaje de flotilla también lo indican. Límite JSON subido a 8 MB en `main.ts`.
- Probado por API: pedido #7 (de prueba) con comprobante.
- **Comandas impresas (ticket):** en el panel, botón "🖨️ Imprimir comanda" por pedido e interruptor "Imprimir solo" (imprime los
  pedidos en curso que lleguen después de encenderlo; los ya impresos se recuerdan en localStorage). Ancho 80 mm (72 mm útiles) o
  58 mm, se cambia con "🧻". El ticket se arma en el navegador (`ticket()` en `public/panel/index.html`) y se imprime con
  `window.print()` + CSS `@media print`. Sin diálogo: Chrome con `--kiosk-printing` (guía en `docs/impresora-de-tickets.md`).
  Más adelante: impresoras en la nube (Epson/Star CloudPRNT) para no necesitar computadora.

### ✅ Fase 5 — Render: desplegado en https://mantha.onrender.com (14/10/2026)
- `render.yaml` (Blueprint): web service Node, región oregon, plan free, `healthCheckPath: /health`, autoDeploy.
  Build: `npm ci --include=dev && npm run render:build` (= `nest build` + `prisma migrate deploy`; el plan free no tiene pre-deploy).
  Start: `npm start`. Secretos con `sync: false`; `PANEL_SESION_SECRETO` con `generateValue`; `CHAT_PRUEBA_HABILITADO=true` para demos.
- `URL_PUBLICA` vacía → se usa `RENDER_EXTERNAL_URL` (en `validarEnv`). `engines.node` >= 22.
- Probado en local en modo producción (puerto 3100): /health, /chat, /panel y el PDF del menú responden 200.
- Guía paso a paso: `docs/despliegue-render.md` (plan free se duerme a los 15 min; UptimeRobot a /health lo evita).
- Comprobado en Render: /health, /chat, /panel, PDF del menú, webhook rechaza token incorrecto, y fuera de horario contesta "cerrado".
- Falta: probar un pedido con Claude en Render dentro del horario (o con `MANTHA_IGNORAR_HORARIO=true` en Render, y regresarlo a false);
  cuando Meta desbloquee la cuenta, poner `https://mantha.onrender.com/webhook` en Meta (ya no se usa el túnel).

### Pendientes
- **8 datos POR CONFIRMAR con el restaurante** (se ven en `/api/restaurantes/crunchi-sushi/menu/por-confirmar`):
  - las opciones de proteína de los platillos salteados;
  - a qué rollos aplica "con/sin alga" (hoy: Empanizados, con queso spicy, en tocino, Naturales y Horneados; no en promociones)
    y si "sin alga" cambia el precio o la envoltura;
  - el precio de los extras en las 5 promociones de rollos.
- Aviso de Prisma: `package.json#prisma` (configuración del seed) quedará obsoleto en Prisma 7. Funciona en la 6.19; migrar a `prisma.config.ts` al actualizar.
- Plan gratuito de Supabase: se pausa tras ~7 días sin actividad (se reactiva con "Restore project").

## Problemas resueltos (no repetir)
- **P1000 Authentication failed (Supabase):** al reemplazar `[YOUR-PASSWORD]` quedaron los corchetes `[ ]` en la contraseña.
  ✅ Resuelto. El usuario debe ser `postgres.<ref-del-proyecto>`, sin corchetes.
- **`Cannot find module dist/main`:** `incremental: true` + `deleteOutDir` dejaban un `.tsbuildinfo` que evitaba compilar.
  ✅ Resuelto quitando `incremental` del tsconfig.
- **WhatsApp: el botón "Probar" de Meta llega pero los mensajes reales no:** la app no estaba suscrita a la WABA.
  ✅ Resuelto con `POST /v23.0/<WABA_ID>/subscribed_apps` (con el token). Se revisa con `GET` al mismo endpoint.
- **WhatsApp acepta el envío (200) pero no llega:** el error real viene después en un estado `failed` del webhook (ya se registra).
  Revisar `GET /<WABA_ID>?fields=health_status` para ver por qué la cuenta está bloqueada.
- **`prepared statement "s0" already exists`:** pasa sin `pgbouncer=true` detrás de un pooler. Mantenerlo en `DATABASE_URL`.

## Entorno del usuario (Windows)
- El usuario de Windows se llama `´pc` y eso rompe algunas rutas del PATH.
  - `gh` puede no estar en el PATH: usar `"/c/Program Files/GitHub CLI/gh.exe"`.
  - `winget`: usar `$env:LOCALAPPDATA\Microsoft\WindowsApps\winget.exe`.
- `.env` nunca se sube (está en `.gitignore`); solo `.env.example`. **No mostrar secretos en pantalla**: al revisar `.env`,
  enmascarar la contraseña.
