Vamos a construir "Mantha", un sistema de pedidos por WhatsApp con IA para restaurantes. Lema: "Mantha, la que escucha tus pedidos". El primer cliente es un restaurante de sushi en Culiacán llamado "Crunchi Sushi". Lo voy a vender a más restaurantes, así que debe ser profesional y estar preparado para varios restaurantes desde el inicio. El proyecto, el package.json y los textos del sistema usan el nombre Mantha; Crunchi Sushi es solo el primer restaurante cargado en la base de datos. Trabajaremos por fases; al terminar cada fase, detente, explícame cómo probarla y espera mi confirmación antes de seguir.

## Stack
- NestJS + TypeScript (modo estricto)
- Prisma + PostgreSQL en Supabase. Usa DATABASE_URL (pooler, con ?pgbouncer=true) y DIRECT_URL (conexión directa para migraciones)
- SDK oficial de Anthropic para TypeScript (@anthropic-ai/sdk), modelo claude-haiku-5-5, usando tool use
- WhatsApp Cloud API de Meta (Graph API) con fetch o axios, SIN Twilio
- @nestjs/config para variables de entorno, con .env.example documentado
- @nestjs/serve-static para servir páginas HTML simples (chat de prueba y panel de cocina)
- Listo para desplegar en Render (scripts de build y start, puerto desde process.env.PORT)

## Módulos
- restaurantes: cada restaurante tiene id, nombre, slug, phone_number_id de WhatsApp, contraseña del panel y configuración (horario, costo_envio_default, nombre de la flotilla de reparto). Todo lo demás se relaciona a un restaurante (multi-restaurante desde el inicio).
- menu: categorías, productos (nombre, descripción corta, precio, activo) y opciones/extras con costo. Se carga con un seed de Prisma.
- conversaciones: estado de cada cliente por restaurante (teléfono, estado, carrito actual, datos del cliente, historial reciente de mensajes para dar contexto a Claude).
- pedidos: pedidos confirmados con folio por restaurante, productos, extras, subtotal, costo de envío, total, datos del cliente y estado (nuevo, en_preparacion, listo_o_en_camino, entregado, cancelado).
- entregas: todo lo relacionado con domicilio (ubicación, costo de envío, cambio, mensaje para la flotilla). Debe estar aislado en su propio módulo para poder cambiarlo después sin tocar lo demás.
- ia: integración con Claude usando tool use.
- whatsapp: webhook y envío de mensajes (fase 4).
- chat-prueba: endpoint para el chat web local.

## Núcleo (independiente del canal)
Un servicio con procesarMensaje(restauranteId, clienteId, mensaje) que devuelve una lista de respuestas. El mensaje puede ser texto o una ubicación (latitud/longitud). El chat de prueba y WhatsApp usan exactamente el mismo servicio.

## Reglas para la IA (muy importante)
- Claude NUNCA calcula precios ni inventa productos. Solo decide qué herramienta llamar.
- Herramientas: mostrar_categorias, mostrar_productos(categoria), agregar_producto(nombre, cantidad, extras), quitar_producto(nombre), ver_carrito, guardar_datos_cliente(nombre, tipo_entrega, direccion, referencias, forma_pago, paga_con), confirmar_pedido, hablar_con_persona.
- El código ejecuta cada herramienta: busca el producto en la base de datos con coincidencia aproximada ("cordon blue" = "PROMO CORDON BLUE"), valida extras y calcula subtotal, envío y total. Si un producto no existe, devuelve un error claro para que Claude sugiera lo más parecido.
- Valida con Zod los argumentos de cada herramienta.
- La asistente se llama Mantha y se presenta en el saludo como la asistente del restaurante, por ejemplo: "¡Hola! Soy Mantha, de Crunchi Sushi 🍣 ¿A nombre de quién va tu pedido?". El nombre del restaurante sale de la base de datos, no fijo en el código.
- System prompt: amable, breve, español mexicano, emojis moderados, mensajes cortos tipo WhatsApp, nunca párrafos largos. Solo habla del restaurante y sus pedidos.
- Incluye en el contexto de Claude el menú resumido del restaurante y el carrito actual.

## Flujo de conversación
1. Saludo. Pedir nombre y si es a domicilio o para recoger en Plaza Tec.
2. Si es a domicilio: pedir la UBICACIÓN de WhatsApp (pin). Si el cliente no puede, aceptar dirección escrita y pedir referencias (color de casa, entre qué calles).
3. Mostrar el menú por categorías o dejar que escriba directo lo que quiere.
4. Si el primer mensaje es "Hola, vengo de crunchisushi.ola.click. Deseo realizar el siguiente pedido:" sin productos, saludar y seguir el flujo normal. Si trae productos, interpretarlos como pedido y pedir después los datos que falten.
5. Entender texto libre, ej: "dame 2 promo cordon blue con tampico y una tostada roka".
6. Preguntar extras pendientes (empanizar, tampico, gratinado, salsa de boneless).
7. Preguntar forma de pago (efectivo o transferencia). Si es efectivo, preguntar "¿con cuánto vas a pagar?" para calcular el cambio.
8. Mostrar resumen: productos con cantidad y precio, extras, subtotal, envío como línea aparte, total, nombre y tipo de entrega. Avisar: "El envío es de $50, puede variar según tu zona". Pedir confirmación.
9. Al confirmar, crear el pedido con folio y estado "nuevo".
10. El cliente puede agregar, quitar o cambiar productos en cualquier momento antes de confirmar, y pedir hablar con una persona.

## Entregas a domicilio (flotilla externa)
El restaurante no tiene repartidores propios: trabaja con UNA flotilla externa y le avisa los pedidos por un grupo de WhatsApp. El envío normalmente cuesta $50 MXN y puede variar según la zona.
- costo_envio_default viene de la configuración del restaurante, nunca fijo en el código.
- El pedido guarda: latitud/longitud o dirección, referencias, costo_envio, forma_pago, paga_con y cambio.
- No uses grupos de WhatsApp desde la API. El aviso a la flotilla se hace desde el panel (fase 3).
- Formato del mensaje para la flotilla:
  🛵 PEDIDO #folio - Crunchi Sushi
  👤 Nombre - teléfono
  📍 link de Google Maps (o dirección) + referencias
  💰 Cobrar: $total (incluye envío $X)
  💳 Pago: efectivo, paga con $X, cambio $X / transferencia (ya pagado)
  📦 N productos

## Sucursales
El restaurante tiene 3 sucursales en Culiacán (están en menu-crunchi.json), pero por ahora el bot SOLO atiende la sucursal Plaza Tec de Culiacán (horario 10:00 am a 11:00 pm, todos los días).
- Modela una tabla de sucursales relacionada al restaurante, con un campo "activa". Carga las 3 en el seed, pero solo Plaza Tec con activa = true.
- Mientras haya una sola sucursal activa, el bot NO pregunta sucursal: todos los pedidos se asignan a Plaza Tec automáticamente.
- Fuera del horario de Plaza Tec, el bot avisa que está cerrado, da el horario y no toma pedidos.
- Cada pedido guarda su sucursal. Deja preparado un campo de latitud/longitud por sucursal (vacío por ahora) para que más adelante, al activar otra sucursal, el bot pregunte o asigne por ubicación sin cambiar la estructura.

## Fase 1: proyecto, base de datos y menú
Crea el proyecto NestJS, el schema de Prisma y las migraciones. El seed debe leer el archivo menu-crunchi.json (lo pondré en la raíz del proyecto) y cargar el restaurante, sus sucursales y el menú completo:
- 17 categorías y 170 productos con nombre, descripción y precio.
- "grupos_opciones": opciones obligatorias sin costo (salsa, proteína, relleno, bebida de la promo, etc.) que se asignan a los productos que las listan en "grupos". El bot debe preguntar cada grupo obligatorio antes de agregar el producto al carrito.
- "extras_para_rollos": extras con costo que se pueden agregar a cualquier rollo. Si un producto tiene "extras_permitidos", ofrece solo esos.
- Los valores marcados como "POR CONFIRMAR" se cargan igual, con una nota para que yo los revise.
El seed debe poder ejecutarse varias veces sin duplicar datos (upsert), para que cuando cambien precios solo actualice el JSON y vuelva a correrlo.

## Fase 2: núcleo con IA + chat de prueba
Implementa el núcleo y las herramientas de Claude. Crea la página /chat (HTML + JS simple servido por Nest) que se vea como WhatsApp: encabezado con "Crunchi Sushi", burbujas verdes y blancas, indicador de "escribiendo...", botón para reiniciar la conversación y un botón para simular el envío de una ubicación (con coordenadas de prueba en Culiacán). Esto es para probar rápido sin límites.

## Fase 3: panel de cocina
Página /panel/:slug protegida con la contraseña del restaurante.
- Lista de pedidos con folio, hora, productos, subtotal, envío, total, datos del cliente, ubicación y forma de pago.
- Botones para cambiar el estado. Al cambiar a "en preparación" y "listo o en camino", el bot avisa al cliente por el mismo canal.
- Campo para editar el costo de envío de un pedido. Si cambia, se recalcula el total y el bot le avisa al cliente.
- Botón "Enviar a flotilla" que abre WhatsApp con un enlace wa.me/?text=... con el mensaje ya armado, para que el encargado elija el grupo. En computadora, también un botón "Copiar".
- Se actualiza sola cada pocos segundos y hace un sonido cuando llega un pedido nuevo.

## Fase 4: WhatsApp Cloud API
Webhook GET /webhook (verificación con VERIFY_TOKEN) y POST /webhook. Identifica el restaurante por el phone_number_id del mensaje. Responde 200 a Meta de inmediato y procesa el mensaje sin bloquear. Evita procesar dos veces el mismo mensaje (guarda los IDs ya procesados). Acepta mensajes de texto, de ubicación y respuestas interactivas. Usa mensajes interactivos: listas para categorías y productos, botones para confirmar, domicilio o recoger, y solicitud de ubicación. Valida la firma X-Hub-Signature-256 con el APP_SECRET.

## Fase 5: despliegue en Render
Configuración de build y start, migraciones de Prisma en el despliegue, variables de entorno necesarias e instrucciones paso a paso.

Empieza con la Fase 1.
