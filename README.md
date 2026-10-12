# Mantha

> Mantha, la que escucha tus pedidos.

Sistema de pedidos por WhatsApp con IA para restaurantes (multi-restaurante). Primer restaurante: Crunchi Sushi.

## Requisitos
- Node.js 20+
- Proyecto de Supabase (PostgreSQL)

## Puesta en marcha
```bash
npm install
cp .env.example .env          # llena DATABASE_URL, DIRECT_URL y PANEL_PASSWORD_INICIAL
npm run db:migrate:deploy     # crea las tablas
npm run db:seed               # carga restaurante, sucursales y menú desde menu-crunchi.json
npm run start:dev
```

## Actualizar el menú
Edita `menu-crunchi.json` y vuelve a correr `npm run db:seed`. El seed hace upsert: actualiza precios y
descripciones, agrega lo nuevo y marca como inactivo lo que ya no esté en el JSON (no borra nada).

Otro restaurante: `npx prisma db seed -- --menu otro-restaurante.json`.

Los rollos aceptan los `extras_para_rollos` según su categoría (lista en `prisma/seed.ts`,
o `"es_rollo": true` en la categoría del JSON). Si un producto tiene `extras_permitidos`, solo se ofrecen esos.

## Endpoints (fase 1)
- `GET /health`
- `GET /api/restaurantes`
- `GET /api/restaurantes/:slug`
- `GET /api/restaurantes/:slug/menu`
- `GET /api/restaurantes/:slug/menu/por-confirmar`

## Chat de prueba (fase 2)
Pon tu `ANTHROPIC_API_KEY` en `.env`, corre `npm run start:dev` y abre http://localhost:3000/chat
(otro restaurante: `/chat?r=<slug>`). Botón 📍 = ubicación de prueba en Culiacán; ⟳ = reiniciar la conversación;
🧾 = comandas de los pedidos confirmados en la sesión (como las verá la cocina).
El menú, las opciones obligatorias (salsa, bebida, con/sin alga…) y la confirmación llegan como botones y listas para tocar,
igual que los mensajes interactivos de WhatsApp (máx. 3 botones; listas de 10 renglones, con "ver más" y "otras categorías").
Fuera del horario de la sucursal el bot no toma pedidos; para probar a cualquier hora usa `MANTHA_IGNORAR_HORARIO=true`.

- `POST /api/chat-prueba/:slug/mensaje` — `{ sesionId, mensaje: { tipo: "texto", texto } | { tipo: "ubicacion", latitud, longitud } | { tipo: "seleccion", id, titulo } }`
  → `{ respuestas: [{ tipo: "texto" | "botones" | "lista", … }] }`
- `GET /api/chat-prueba/:slug/comandas?sesionId=…` — comandas de los pedidos de esa sesión
- `GET /api/restaurantes/:slug/menu/pdf` — menú en PDF generado desde la base de datos (Mantha lo manda si piden el menú completo y el restaurante no tiene tienda en línea; si la tiene, manda ese link con fotos)
- `POST /api/chat-prueba/:slug/reiniciar` — `{ sesionId }`

Cómo funciona: `NucleoService.procesarMensaje(restauranteId, clienteId, mensaje, canal)` es el núcleo que usarán
igual el chat y WhatsApp. Claude (`claude-haiku-5-5`, tool use) solo decide qué herramienta llamar; el código busca
productos con coincidencia aproximada, valida opciones obligatorias y extras, y calcula subtotal, envío, total y cambio.
El menú, el resumen y la confirmación los arma el código y se le envían directo al cliente.
La **comanda** se crea al confirmar el pedido (`confirmar_pedido` → pedido con folio y estado `nuevo`); la cocina la ve en el panel.

## Panel de cocina (fase 3)
Abre http://localhost:3000/panel/crunchi-sushi y entra con la contraseña del restaurante
(la que se puso en `PANEL_PASSWORD_INICIAL` al crear el restaurante; para cambiarla: `npm run panel:password -- crunchi-sushi <nueva>`).

- Pedidos en curso y terminados; se actualiza cada 5 s y suena 🔔 cuando llega un pedido nuevo (toca el botón de sonido una vez para activarlo).
- Botón para avanzar el estado: nuevo → en preparación → listo / en camino → entregado (también cancelar y reabrir).
  Al pasar a "en preparación" y a "listo / en camino", Mantha le avisa al cliente por el mismo canal.
- Costo de envío editable: recalcula total y cambio y le avisa al cliente.
- "Enviar a flotilla" abre WhatsApp (`wa.me/?text=`) con el mensaje armado para que elijas el grupo; "Copiar" lo copia.
- En producción define `PANEL_SESION_SECRETO` (32+ caracteres) para que las sesiones no se pierdan al reiniciar.
