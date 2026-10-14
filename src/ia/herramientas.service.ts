import { randomBytes } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { buscar } from '../common/busqueda';
import { aCentavos, formatearDinero } from '../common/dinero';
import { ItemCarrito } from '../conversaciones/estado';
import { EntregasService } from '../entregas/entregas.service';
import { CategoriaCatalogo, ProductoCatalogo } from '../menu/catalogo';
import { LIMITES, MensajeEntrante, recortar, Respuesta, RespuestaLista } from '../nucleo/tipos';
import { PagosService } from '../pagos/pagos.service';
import { PedidosService } from '../pedidos/pedidos.service';
import { calcularResumen, firmarResumen, importeItem, Resumen, textoLineas, textoTotales } from '../pedidos/resumen';
import { ContextoTurno } from './contexto';

/**
 * Herramientas que Claude puede usar. Claude solo decide cuál llamar y con qué argumentos;
 * aquí se buscan los productos, se validan opciones y extras y se calcula todo el dinero.
 * Los listados, el resumen y la confirmación los arma el código y se le envían directo al cliente.
 */

// ───────────────────────────── Argumentos (Zod) ─────────────────────────────

const texto = (max = 200) => z.string().trim().min(1).max(max);

const argumentos = {
  mostrar_categorias: z.object({}),
  enviar_menu_completo: z.object({}),
  mostrar_productos: z.object({ categoria: texto(), pagina: z.number().int().min(1).max(20).default(1) }),
  agregar_producto: z.object({
    nombre: texto(),
    cantidad: z.number().int().min(1).max(50).default(1),
    opciones: z.array(z.object({ grupo: z.string().trim().max(100).default(''), opcion: texto() })).max(10).default([]),
    extras: z.array(texto()).max(10).default([]),
    notas: z.string().trim().max(200).optional(),
  }),
  quitar_producto: z
    .object({
      nombre: z.string().trim().max(200).optional(),
      id_renglon: z.string().trim().max(20).optional(),
      cantidad: z.number().int().min(1).max(50).optional(),
    })
    .refine((a) => a.nombre || a.id_renglon, 'Indica nombre o id_renglon'),
  editar_producto: z
    .object({
      nombre: z.string().trim().max(200).optional(),
      id_renglon: z.string().trim().max(20).optional(),
      opciones: z.array(z.object({ grupo: z.string().trim().max(100).default(''), opcion: texto() })).max(10).default([]),
      notas: z.string().trim().max(200).optional(),
    })
    .refine((a) => a.nombre || a.id_renglon, 'Indica nombre o id_renglon'),
  ver_carrito: z.object({}),
  preguntar_con_botones: z.object({
    pregunta: texto(300),
    opciones: z.array(texto(LIMITES.tituloBoton)).min(2).max(LIMITES.botones),
  }),
  guardar_datos_cliente: z.object({
    nombre: z.string().trim().min(1).max(100).optional(),
    tipo_entrega: z.enum(['domicilio', 'recoger']).optional(),
    direccion: z.string().trim().min(3).max(300).optional(),
    referencias: z.string().trim().min(1).max(300).optional(),
    forma_pago: z.enum(['efectivo', 'transferencia']).optional(),
    paga_con: z.number().positive().max(100_000).optional(),
  }),
  enviar_datos_bancarios: z.object({}),
  confirmar_pedido: z.object({}),
  hablar_con_persona: z.object({ motivo: z.string().trim().max(300).optional() }),
} as const;

type NombreHerramienta = keyof typeof argumentos;

// ─────────────────────────── Definiciones para Claude ───────────────────────────

export const DEFINICIONES_HERRAMIENTAS: Anthropic.Tool[] = [
  {
    name: 'mostrar_categorias',
    description:
      'Envía al cliente el menú como lista para tocar (categorías → productos). Úsala cuando pida ver el menú o no sepa qué pedir.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'enviar_menu_completo',
    description:
      'Envía al cliente el menú completo para verlo con calma (link a la tienda en línea con fotos o, si no hay, un PDF). ' +
      'Úsala cuando pida el menú en PDF, con fotos, como archivo, el link o "el menú completo".',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'mostrar_productos',
    description:
      'Envía al cliente los productos de una categoría (lista para tocar, con precios). También te devuelve descripciones, opciones y extras de cada producto.',
    input_schema: {
      type: 'object',
      properties: {
        categoria: { type: 'string', description: 'Nombre de la categoría, como la escribió el cliente' },
        pagina: { type: 'integer', minimum: 1, description: 'Página, si el cliente pide ver más (por defecto 1)' },
      },
      required: ['categoria'],
    },
  },
  {
    name: 'agregar_producto',
    description:
      'Agrega un producto al carrito. Busca el nombre aproximado en el menú. Si el producto tiene grupos de opciones obligatorios ' +
      '(salsa, proteína, relleno, bebida, alga…) pasa en "opciones" los que el cliente ya dijo; si falta alguno, no se agrega y ' +
      'el sistema le pregunta al cliente con botones. Llama una vez por cada producto distinto.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Nombre del producto como lo dijo el cliente, p. ej. "promo cordon blue"' },
        cantidad: { type: 'integer', minimum: 1, description: 'Cuántas piezas/órdenes (por defecto 1)' },
        opciones: {
          type: 'array',
          description: 'Opciones elegidas de los grupos obligatorios',
          items: {
            type: 'object',
            properties: {
              grupo: { type: 'string', description: 'Nombre del grupo, p. ej. "Salsa"' },
              opcion: { type: 'string', description: 'Opción elegida, p. ej. "BBQ"' },
            },
            required: ['opcion'],
          },
        },
        extras: {
          type: 'array',
          items: { type: 'string' },
          description: 'Extras con costo que pidió (p. ej. "tampico", "gratinado"). Aplican a cada pieza.',
        },
        notas: { type: 'string', description: 'Indicaciones sin costo para cocina, p. ej. "sin pepino", "sin queso", "salsa aparte"' },
      },
      required: ['nombre'],
    },
  },
  {
    name: 'editar_producto',
    description:
      'Cambia las opciones (p. ej. "Alga: Sin alga") o las notas de un producto que ya está en el carrito, sin quitarlo. ' +
      'Aplica a todas las piezas del renglón; si solo cambia una pieza, quita una y agrégala de nuevo con el cambio.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Nombre aproximado del producto en el carrito' },
        id_renglon: { type: 'string', description: 'id del renglón del carrito, si lo conoces (más preciso)' },
        opciones: {
          type: 'array',
          description: 'Opciones nuevas; solo cambian los grupos que mandes',
          items: {
            type: 'object',
            properties: { grupo: { type: 'string' }, opcion: { type: 'string' } },
            required: ['opcion'],
          },
        },
        notas: { type: 'string', description: 'Notas nuevas (reemplazan las anteriores). Cadena vacía para borrarlas' },
      },
    },
  },
  {
    name: 'quitar_producto',
    description:
      'Quita un producto del carrito (o solo algunas piezas si das "cantidad"). Para cambiar un producto, quítalo y agrega el nuevo.',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string', description: 'Nombre aproximado del producto en el carrito' },
        id_renglon: { type: 'string', description: 'id del renglón del carrito, si lo conoces (más preciso)' },
        cantidad: { type: 'integer', minimum: 1, description: 'Cuántas piezas quitar. Si se omite, quita el renglón completo' },
      },
    },
  },
  {
    name: 'ver_carrito',
    description:
      'Envía al cliente el resumen del pedido con precios, envío, total, nombre, entrega y pago, calculados por el sistema. ' +
      'Úsala antes de confirmar y cuando el cliente pregunte cuánto lleva. Te dice qué datos faltan.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'preguntar_con_botones',
    description:
      'Le hace al cliente una pregunta con 2 o 3 botones para que solo toque su respuesta, p. ej. "¿Es a domicilio o para recoger?" ' +
      'con ["A domicilio", "Recoger"], o la forma de pago con ["Efectivo", "Transferencia"]. La pregunta la envía la herramienta: no la escribas tú.',
    input_schema: {
      type: 'object',
      properties: {
        pregunta: { type: 'string' },
        opciones: { type: 'array', items: { type: 'string', maxLength: 20 }, minItems: 2, maxItems: 3 },
      },
      required: ['pregunta', 'opciones'],
    },
  },
  {
    name: 'guardar_datos_cliente',
    description:
      'Guarda los datos del cliente conforme los vaya dando. Solo manda los campos que el cliente dijo. ' +
      '"paga_con" es el billete con el que pagará en efectivo (en pesos).',
    input_schema: {
      type: 'object',
      properties: {
        nombre: { type: 'string' },
        tipo_entrega: { type: 'string', enum: ['domicilio', 'recoger'] },
        direccion: { type: 'string', description: 'Dirección escrita, solo si no puede mandar su ubicación' },
        referencias: { type: 'string', description: 'Color de casa, entre qué calles, etc.' },
        forma_pago: { type: 'string', enum: ['efectivo', 'transferencia'] },
        paga_con: { type: 'number', description: 'Con cuánto paga en efectivo, en pesos' },
      },
    },
  },
  {
    name: 'enviar_datos_bancarios',
    description:
      'Le reenvía al cliente los datos bancarios del restaurante para pagar por transferencia. El sistema ya se los manda solo ' +
      'cuando elige transferencia y al confirmar el pedido; úsala solo si los vuelve a pedir. Nunca escribas tú datos bancarios.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'confirmar_pedido',
    description:
      'Crea el pedido. Solo úsala cuando el cliente ya vio el resumen (ver_carrito) y dijo que sí lo confirma.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'hablar_con_persona',
    description: 'Avisa al restaurante que el cliente quiere hablar con una persona, o cuando no puedas resolver lo que pide.',
    input_schema: { type: 'object', properties: { motivo: { type: 'string' } } },
  },
];

// ───────────────────────────────── Ejecución ─────────────────────────────────

/**
 * Resultado que ve Claude. "ok: false" lleva un error claro para que corrija o le pregunte al cliente.
 * "fin_del_turno": ya se le envió al cliente algo que espera su respuesta (menú, botones, resumen); si las
 * herramientas del paso salen bien y alguna lo marca, el turno termina sin volver a llamar a Claude (no repite ni agrega texto de más).
 */
type Resultado = Record<string, unknown> & { ok: boolean; fin_del_turno?: boolean };

@Injectable()
export class HerramientasService {
  private readonly logger = new Logger(HerramientasService.name);

  constructor(
    private readonly entregas: EntregasService,
    private readonly pedidos: PedidosService,
    private readonly pagos: PagosService,
  ) {}

  async ejecutar(ctx: ContextoTurno, nombre: string, entrada: unknown): Promise<Resultado> {
    if (!(nombre in argumentos)) return { ok: false, error: `No existe la herramienta "${nombre}"` };
    const herramienta = nombre as NombreHerramienta;
    const parseo = argumentos[herramienta].safeParse(entrada ?? {});
    if (!parseo.success) {
      return { ok: false, error: 'Argumentos inválidos', detalles: parseo.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`) };
    }
    const a = parseo.data;
    switch (herramienta) {
      case 'mostrar_categorias':
        return this.mostrarCategorias(ctx);
      case 'enviar_menu_completo':
        return this.enviarMenuCompleto(ctx);
      case 'mostrar_productos':
        return this.mostrarProductos(ctx, a as z.infer<(typeof argumentos)['mostrar_productos']>);
      case 'agregar_producto':
        return this.agregarProducto(ctx, a as z.infer<(typeof argumentos)['agregar_producto']>);
      case 'quitar_producto':
        return this.quitarProducto(ctx, a as z.infer<(typeof argumentos)['quitar_producto']>);
      case 'editar_producto':
        return this.editarProducto(ctx, a as z.infer<(typeof argumentos)['editar_producto']>);
      case 'ver_carrito':
        return this.verCarrito(ctx);
      case 'preguntar_con_botones':
        return this.preguntarConBotones(ctx, a as z.infer<(typeof argumentos)['preguntar_con_botones']>);
      case 'guardar_datos_cliente':
        return this.guardarDatos(ctx, a as z.infer<(typeof argumentos)['guardar_datos_cliente']>);
      case 'enviar_datos_bancarios':
        return this.enviarDatosBancarios(ctx);
      case 'confirmar_pedido':
        return this.confirmarPedido(ctx);
      case 'hablar_con_persona':
        return this.hablarConPersona(ctx, a as z.infer<(typeof argumentos)['hablar_con_persona']>);
    }
  }

  /** Resumen calculado con el estado actual del turno. */
  resumen(ctx: ContextoTurno): Resumen {
    const envio = this.entregas.costoEnvio(ctx.restaurante, ctx.datos.tipoEntrega);
    return calcularResumen(ctx.carrito, ctx.datos, envio, this.entregas.faltantes(ctx.datos));
  }

  private enviar(ctx: ContextoTurno, respuesta: Respuesta | string, paraHistorial: string): void {
    ctx.salida.push({ respuesta: typeof respuesta === 'string' ? { tipo: 'texto', texto: respuesta } : respuesta, paraHistorial });
  }

  // ── Navegación del menú (listas para tocar) ──

  /**
   * Botones y renglones de navegación ("ver categoría", "ver más", "otras categorías"):
   * se resuelven aquí, sin preguntarle a Claude. Devuelve false si el id no es de navegación.
   */
  navegar(ctx: ContextoTurno, id: string): boolean {
    const menu = /^menu:(\d+)$/.exec(id);
    if (menu) {
      this.enviarCategorias(ctx, Number(menu[1]));
      return true;
    }
    const cat = /^cat:(.+):(\d+)$/.exec(id);
    if (cat) {
      const categoria = ctx.catalogo.categorias.find((c) => c.nombre === cat[1]);
      if (categoria) this.enviarProductos(ctx, categoria, Number(cat[2]));
      else this.enviarCategorias(ctx, 1); // el menú cambió desde que se mandó la lista
      return true;
    }
    return false;
  }

  /** Convierte el toque de un botón o renglón (que no es de navegación) en el texto que lee Claude. */
  textoDeSeleccion(ctx: ContextoTurno, seleccion: Extract<MensajeEntrante, { tipo: 'seleccion' }>): string {
    const [tipo, ...partes] = seleccion.id.split(':');
    if (tipo === 'prod') {
      const producto = ctx.catalogo.productos.find((p) => p.id === partes[0]);
      if (producto) return `Quiero ${producto.nombre} (lo elegí en el menú)`;
    }
    if (tipo === 'opc') {
      const producto = ctx.catalogo.productos.find((p) => p.id === partes[0]);
      const grupo = producto?.grupos[Number(partes[1])];
      const opcion = grupo?.opciones[Number(partes[2])];
      if (producto && grupo && opcion) return `${opcion} (${grupo.nombre} de ${producto.nombre})`;
    }
    if (seleccion.id === 'confirmar') return 'Sí, confirmo mi pedido';
    if (seleccion.id === 'cambiar') return 'Quiero hacer un cambio a mi pedido';
    return seleccion.titulo || seleccion.id;
  }

  /** Categorías del menú como lista (WhatsApp permite 10 renglones por lista, así que se pagina). */
  enviarCategorias(ctx: ContextoTurno, pagina: number): void {
    const { items, pagina: p, paginas, haySiguiente } = paginar(ctx.catalogo.categorias, pagina, 0);
    const filas = items.map((c) =>
      fila(`cat:${c.nombre}:1`, c.nombre, `${c.productos.length} ${c.productos.length === 1 ? 'producto' : 'productos'}`),
    );
    if (haySiguiente) filas.push({ id: `menu:${p + 1}`, titulo: '➡️ Más categorías', descripcion: `Página ${p + 1} de ${paginas}` });
    const deTantas = paginas > 1 ? ` (${p}/${paginas})` : '';
    this.enviar(
      ctx,
      {
        tipo: 'lista',
        texto: `📋 *Menú de ${ctx.restaurante.nombre}*${deTantas}\nToca *Ver menú* para elegir una categoría, o escríbeme directo lo que se te antoje.`,
        boton: 'Ver menú',
        secciones: [{ titulo: 'Categorías', filas }],
      },
      `[Se le mostró el menú para tocar: categorías${deTantas}]`,
    );
  }

  /** Productos de una categoría como lista, con precio, "ver más" y regreso a las categorías. */
  enviarProductos(ctx: ContextoTurno, categoria: CategoriaCatalogo, pagina: number): { pagina: number; paginas: number } {
    const { items, pagina: p, paginas, haySiguiente } = paginar(categoria.productos, pagina, 1);
    const filas = items.map((prod) =>
      fila(`prod:${prod.id}`, prod.nombre, [formatearDinero(prod.precio), prod.descripcion].filter(Boolean).join(' · ')),
    );
    const navegacion: Fila[] = [];
    if (haySiguiente) {
      navegacion.push({
        id: `cat:${categoria.nombre}:${p + 1}`,
        titulo: '➡️ Ver más',
        descripcion: recortar(`Más de ${categoria.nombre} (página ${p + 1} de ${paginas})`, LIMITES.descripcionFila),
      });
    }
    navegacion.push({ id: 'menu:1', titulo: '⬅️ Otras categorías', descripcion: 'Regresar al menú' });

    const extras = categoria.esRollo ? (categoria.productos[0]?.extras ?? []) : [];
    const pie = extras.length
      ? `\n_A tu rollo le puedes agregar extras (${extras
          .slice(0, 3)
          .map((e) => e.nombre.toLowerCase())
          .join(', ')}…)._`
      : '';
    const deTantas = paginas > 1 ? ` (${p}/${paginas})` : '';
    this.enviar(
      ctx,
      {
        tipo: 'lista',
        texto: `🍣 *${categoria.nombre}*${deTantas}\nToca *Ver productos* para elegir uno.${pie}`,
        boton: 'Ver productos',
        secciones: [
          { titulo: recortar(categoria.nombre, LIMITES.tituloSeccion), filas },
          { titulo: 'Más opciones', filas: navegacion },
        ],
      },
      `[Se le mostraron para tocar los productos de ${categoria.nombre}${deTantas}]`,
    );
    return { pagina: p, paginas };
  }

  // ── mostrar_categorias ──
  private mostrarCategorias(ctx: ContextoTurno): Resultado {
    this.enviarCategorias(ctx, 1);
    return {
      ok: true,
      enviado_al_cliente: true,
      categorias: ctx.catalogo.categorias.map((c) => c.nombre),
      nota: 'El cliente ya ve el menú para tocar; no lo repitas ni escribas nada más.',
      fin_del_turno: true,
    };
  }

  // ── enviar_menu_completo ──
  /**
   * Menú completo para ver con calma. Si el restaurante tiene tienda en línea (con fotos), se manda su link;
   * si no, el PDF generado desde la base de datos.
   */
  private enviarMenuCompleto(ctx: ContextoTurno): Resultado {
    const nombre = ctx.restaurante.nombre;
    const pie = 'Cuando sepas qué se te antoja, escríbemelo aquí y lo agrego a tu pedido 🍣';
    const link = ctx.restaurante.fuenteMenu;
    if (link) {
      this.enviar(
        ctx,
        { tipo: 'texto', texto: `📸 Aquí está el menú completo de ${nombre}, con fotos:\n${link}\n\n${pie}`, vistaPrevia: true },
        '[Se le envió el link del menú completo con fotos]',
      );
    } else {
      this.enviar(
        ctx,
        {
          tipo: 'documento',
          url: `/api/restaurantes/${encodeURIComponent(ctx.restaurante.slug)}/menu/pdf`,
          nombreArchivo: `Menú ${nombre}.pdf`,
          texto: `📄 Menú de ${nombre}. ${pie}`,
        },
        '[Se le envió el menú en PDF]',
      );
    }
    return {
      ok: true,
      enviado_al_cliente: true,
      nota: 'El cliente ya recibió el menú completo; no escribas nada más.',
      fin_del_turno: true,
    };
  }

  // ── mostrar_productos ──
  private mostrarProductos(ctx: ContextoTurno, a: z.infer<(typeof argumentos)['mostrar_productos']>): Resultado {
    const r = buscar(a.categoria, ctx.catalogo.categorias, (c) => c.nombre);
    const categoria = r.encontrado;
    if (!categoria) {
      return {
        ok: false,
        error: `No encontré la categoría "${a.categoria}"`,
        categorias_disponibles: ctx.catalogo.categorias.map((c) => c.nombre),
      };
    }
    const { pagina, paginas } = this.enviarProductos(ctx, categoria, a.pagina);
    return {
      ok: true,
      enviado_al_cliente: true,
      nota: 'El cliente ya ve la lista con precios para tocar; no la repitas ni escribas nada más. Usa estos datos solo para responder dudas.',
      categoria: categoria.nombre,
      pagina: `${pagina} de ${paginas}`,
      fin_del_turno: true,
      productos: categoria.productos.map((p) => this.describirProducto(p)),
    };
  }

  /** Pregunta con botones (o con lista, si son muchas o muy largas) la opción que falta de un producto. */
  private preguntarOpcion(ctx: ContextoTurno, producto: ProductoCatalogo, indiceGrupo: number): boolean {
    const grupo = producto.grupos[indiceGrupo];
    if (!grupo || ctx.preguntaEnviada) return false;
    ctx.preguntaEnviada = true;
    const texto = `Para tu *${producto.nombre}* 👇\n*${grupo.nombre}:*`;
    const id = (i: number) => `opc:${producto.id}:${indiceGrupo}:${i}`;
    const caben = grupo.opciones.length <= LIMITES.botones && grupo.opciones.every((o) => o.length <= LIMITES.tituloBoton);
    const respuesta: Respuesta = caben
      ? { tipo: 'botones', texto, botones: grupo.opciones.map((o, i) => ({ id: id(i), titulo: o })) }
      : {
          tipo: 'lista',
          texto,
          boton: 'Elegir',
          secciones: [
            {
              titulo: recortar(grupo.nombre, LIMITES.tituloSeccion),
              filas: grupo.opciones.slice(0, LIMITES.filasLista).map((o, i) => fila(id(i), o)),
            },
          ],
        };
    this.enviar(ctx, respuesta, `[Se le preguntó "${grupo.nombre}" de ${producto.nombre}: ${grupo.opciones.join(' / ')}]`);
    return true;
  }

  private describirProducto(p: ProductoCatalogo) {
    return {
      nombre: p.nombre,
      precio: formatearDinero(p.precio),
      descripcion: p.descripcion ?? undefined,
      opciones_obligatorias: p.grupos.filter((g) => g.obligatorio).map((g) => ({ grupo: g.nombre, opciones: g.opciones })),
      extras: p.extras.length ? p.extras.map((e) => `${e.nombre} (+${formatearDinero(e.precio)})`) : undefined,
    };
  }

  // ── agregar_producto ──
  private agregarProducto(ctx: ContextoTurno, a: z.infer<(typeof argumentos)['agregar_producto']>): Resultado {
    const r = buscar(a.nombre, ctx.catalogo.productos, (p) => p.nombre);
    if (!r.encontrado) {
      return {
        ok: false,
        error: r.ambiguo
          ? `"${a.nombre}" puede ser varios productos; pregúntale al cliente cuál quiere.`
          : `No existe "${a.nombre}" en el menú. Sugiere al cliente lo más parecido, sin inventar productos.`,
        parecidos: r.parecidos.map((p) => `${p.nombre} (${formatearDinero(p.precio)})`),
      };
    }
    const producto = r.encontrado;

    // Opciones obligatorias: cada grupo necesita una opción válida.
    const pendientes = [...a.opciones];
    const opciones: ItemCarrito['opciones'] = [];
    const faltan: { grupo: string; opciones: string[]; indice: number }[] = [];
    for (const [indice, grupo] of producto.grupos.entries()) {
      let elegida: string | null = null;
      for (let i = 0; i < pendientes.length; i++) {
        const o = buscar(pendientes[i]!.opcion, grupo.opciones, (x) => x).encontrado;
        if (o) {
          elegida = o;
          pendientes.splice(i, 1);
          break;
        }
      }
      if (elegida) opciones.push({ grupo: grupo.nombre, opcion: elegida });
      else if (grupo.obligatorio) faltan.push({ grupo: grupo.nombre, opciones: grupo.opciones, indice });
    }
    if (pendientes.length > 0) {
      return {
        ok: false,
        error: `Opción no válida para ${producto.nombre}: ${pendientes.map((p) => `"${p.opcion}"`).join(', ')}`,
        opciones_validas: producto.grupos.map((g) => ({ grupo: g.nombre, opciones: g.opciones })),
      };
    }
    if (faltan.length > 0) {
      // El sistema le pregunta al cliente con botones la primera opción que falta.
      const preguntado = this.preguntarOpcion(ctx, producto, faltan[0]!.indice);
      return {
        ok: false,
        error: `No se agregó todavía: falta elegir ${faltan.map((f) => f.grupo).join(' y ')}.`,
        producto: producto.nombre,
        faltan_opciones: faltan.map(({ grupo, opciones }) => ({ grupo, opciones })),
        nota: preguntado
          ? `El sistema ya le preguntó "${faltan[0]!.grupo}" al cliente con botones: no escribas nada más. Cuando responda, ` +
            'vuelve a llamar agregar_producto con la misma cantidad, extras y notas, y TODAS las opciones que ya eligió.'
          : 'Ya hay otra pregunta con botones en este mensaje. Pregúntale esto cuando responda la anterior.',
        fin_del_turno: preguntado,
      };
    }

    // Extras: solo los permitidos para este producto.
    const extras: ItemCarrito['extras'] = [];
    for (const pedido of a.extras) {
      const e = buscar(pedido, producto.extras, (x) => x.nombre);
      if (!e.encontrado) {
        return {
          ok: false,
          error: producto.extras.length
            ? `El extra "${pedido}" no aplica para ${producto.nombre}.`
            : `${producto.nombre} no admite extras.`,
          extras_permitidos: producto.extras.map((x) => `${x.nombre} (+${formatearDinero(x.precio)})`),
        };
      }
      if (!extras.some((x) => x.nombre === e.encontrado!.nombre)) {
        extras.push({ nombre: e.encontrado.nombre, precio: e.encontrado.precio });
      }
    }

    const notas = a.notas || undefined;
    const igual = ctx.carrito.find(
      (i) =>
        i.productoId === producto.id &&
        JSON.stringify(i.opciones) === JSON.stringify(opciones) &&
        JSON.stringify(i.extras) === JSON.stringify(extras) &&
        i.notas === notas,
    );
    let item: ItemCarrito;
    if (igual) {
      igual.cantidad += a.cantidad;
      item = igual;
    } else {
      item = {
        id: this.nuevoIdRenglon(ctx),
        productoId: producto.id,
        nombre: producto.nombre,
        cantidad: a.cantidad,
        precioUnitario: producto.precio,
        opciones,
        extras,
        notas,
      };
      ctx.carrito.push(item);
    }

    const resumen = this.resumen(ctx);
    const sinElegir = producto.extras.filter((e) => !extras.some((x) => x.nombre === e.nombre));
    return {
      ok: true,
      agregado: {
        id_renglon: item.id,
        producto: item.nombre,
        cantidad_en_carrito: item.cantidad,
        opciones: item.opciones,
        extras: item.extras.map((e) => `${e.nombre} (+${formatearDinero(e.precio)} c/u)`),
        importe_renglon: formatearDinero(importeItem(item)),
      },
      subtotal_carrito: formatearDinero(resumen.subtotal),
      extras_que_puedes_ofrecer:
        extras.length === 0 && sinElegir.length ? sinElegir.map((e) => `${e.nombre} (+${formatearDinero(e.precio)})`) : undefined,
      nota_interna: producto.porConfirmar ? 'Precio por confirmar con el restaurante.' : undefined,
    };
  }

  private nuevoIdRenglon(ctx: ContextoTurno): string {
    let id: string;
    do id = `r${randomBytes(2).toString('hex')}`;
    while (ctx.carrito.some((i) => i.id === id));
    return id;
  }

  // ── quitar_producto ──
  private quitarProducto(ctx: ContextoTurno, a: z.infer<(typeof argumentos)['quitar_producto']>): Resultado {
    const ubicado = this.ubicarRenglon(ctx, a);
    if ('error' in ubicado) return ubicado.error;
    const { item } = ubicado;
    const parcial = a.cantidad !== undefined && a.cantidad < item.cantidad;
    if (parcial) item.cantidad -= a.cantidad!;
    else ctx.carrito.splice(ctx.carrito.indexOf(item), 1);

    const resumen = this.resumen(ctx);
    return {
      ok: true,
      quitado: { producto: item.nombre, piezas: parcial ? a.cantidad : 'todas' },
      carrito: ctx.carrito.map((i) => this.describirRenglon(i)),
      subtotal_carrito: formatearDinero(resumen.subtotal),
    };
  }

  /** Encuentra el renglón del carrito por id o por nombre aproximado. */
  private ubicarRenglon(ctx: ContextoTurno, a: { nombre?: string; id_renglon?: string }): { item: ItemCarrito } | { error: Resultado } {
    if (ctx.carrito.length === 0) return { error: { ok: false, error: 'El carrito está vacío.' } };
    let item: ItemCarrito | undefined;
    if (a.id_renglon) item = ctx.carrito.find((i) => i.id === a.id_renglon);
    if (!item && a.nombre) {
      const nombre = a.nombre;
      const candidatos = ctx.carrito.filter((i) => buscar(nombre, [i], (x) => x.nombre).encontrado);
      if (candidatos.length > 1) {
        return {
          error: {
            ok: false,
            error: `Hay varios renglones de "${nombre}"; pregunta a cuál se refiere y usa id_renglon.`,
            renglones: candidatos.map((i) => this.describirRenglon(i)),
          },
        };
      }
      item = candidatos[0] ?? buscar(nombre, ctx.carrito, (x) => x.nombre).encontrado ?? undefined;
    }
    if (!item) {
      return {
        error: { ok: false, error: 'Ese producto no está en el carrito.', carrito: ctx.carrito.map((i) => this.describirRenglon(i)) },
      };
    }
    return { item };
  }

  // ── editar_producto ──
  private editarProducto(ctx: ContextoTurno, a: z.infer<(typeof argumentos)['editar_producto']>): Resultado {
    const ubicado = this.ubicarRenglon(ctx, a);
    if ('error' in ubicado) return ubicado.error;
    const { item } = ubicado;
    if (a.opciones.length === 0 && a.notas === undefined) {
      return { ok: false, error: 'Indica qué cambiar: opciones o notas.' };
    }

    if (a.opciones.length > 0) {
      const producto = ctx.catalogo.productos.find((p) => p.id === item.productoId);
      if (!producto) return { ok: false, error: `${item.nombre} ya no está en el menú; quítalo y agrega otro producto.` };
      const nuevas = new Map(item.opciones.map((o) => [o.grupo, o.opcion]));
      for (const o of a.opciones) {
        const grupo = producto.grupos.find((g) => buscar(o.opcion, g.opciones, (x) => x).encontrado);
        if (!grupo) {
          return {
            ok: false,
            error: `Opción no válida para ${producto.nombre}: "${o.opcion}"`,
            opciones_validas: producto.grupos.map((g) => ({ grupo: g.nombre, opciones: g.opciones })),
          };
        }
        nuevas.set(grupo.nombre, buscar(o.opcion, grupo.opciones, (x) => x).encontrado!);
      }
      // Mismo orden que los grupos del producto
      item.opciones = producto.grupos
        .filter((g) => nuevas.has(g.nombre))
        .map((g) => ({ grupo: g.nombre, opcion: nuevas.get(g.nombre)! }));
    }
    if (a.notas !== undefined) item.notas = a.notas || undefined;

    return { ok: true, renglon_editado: this.describirRenglon(item), nota: 'Confírmale el cambio en una línea.' };
  }

  describirRenglon(i: ItemCarrito) {
    return {
      id_renglon: i.id,
      producto: i.nombre,
      cantidad: i.cantidad,
      opciones: i.opciones.map((o) => `${o.grupo}: ${o.opcion}`),
      extras: i.extras.map((e) => e.nombre),
      notas: i.notas,
      importe: formatearDinero(importeItem(i)),
    };
  }

  // ── ver_carrito ──
  private verCarrito(ctx: ContextoTurno): Resultado {
    if (ctx.carrito.length === 0) {
      return { ok: true, carrito_vacio: true, nota: 'El carrito está vacío; ayúdale a elegir.' };
    }
    const resumen = this.resumen(ctx);
    const texto = this.textoResumen(ctx, resumen);
    const historial = '[Se le mostró el resumen del pedido con el total]';
    const completo = resumen.faltantes.length === 0;
    ctx.datos.firmaResumen = completo ? firmarResumen(ctx.carrito, ctx.datos, resumen) : undefined;

    if (!completo) {
      this.enviar(ctx, texto, historial);
    } else {
      // Resumen final con botones para confirmar (si es muy largo para un mensaje interactivo, los botones van aparte).
      ctx.preguntaEnviada = true;
      const botones = [
        { id: 'confirmar', titulo: '✅ Confirmar pedido' },
        { id: 'cambiar', titulo: '✏️ Hacer un cambio' },
      ];
      const pregunta = '¿Confirmas tu pedido?';
      if (texto.length + pregunta.length + 2 <= LIMITES.textoInteractivo) {
        this.enviar(ctx, { tipo: 'botones', texto: `${texto}\n\n${pregunta}`, botones }, historial);
      } else {
        this.enviar(ctx, texto, historial);
        this.enviar(ctx, { tipo: 'botones', texto: pregunta, botones }, '');
      }
    }
    return {
      ok: true,
      enviado_al_cliente: true,
      total: formatearDinero(resumen.total),
      faltan: resumen.faltantes,
      nota: completo
        ? 'El cliente ya ve el resumen completo con botones para confirmar o hacer un cambio. No escribas nada más.'
        : 'El cliente ya ve el resumen. No lo repitas: pídele lo que falta, de uno en uno.',
      fin_del_turno: completo,
    };
  }

  // ── preguntar_con_botones ──
  private preguntarConBotones(ctx: ContextoTurno, a: z.infer<(typeof argumentos)['preguntar_con_botones']>): Resultado {
    if (ctx.preguntaEnviada) {
      return { ok: false, error: 'Ya se envió otra pregunta con botones en este mensaje; espera a que el cliente la responda.' };
    }
    ctx.preguntaEnviada = true;
    this.enviar(
      ctx,
      { tipo: 'botones', texto: a.pregunta, botones: a.opciones.map((titulo, i) => ({ id: `btn:${i}`, titulo })) },
      `${a.pregunta} [botones: ${a.opciones.join(' / ')}]`,
    );
    return { ok: true, enviado_al_cliente: true, nota: 'El cliente ya ve la pregunta con botones; no escribas nada más.', fin_del_turno: true };
  }

  textoResumen(ctx: ContextoTurno, resumen: Resumen): string {
    const d = ctx.datos;
    const envio = d.tipoEntrega === 'domicilio' ? this.entregas.avisoEnvio(formatearDinero(resumen.envio)) : null;
    const datos: string[] = [];
    if (d.nombre) datos.push(`👤 ${d.nombre}`);
    if (d.tipoEntrega === 'domicilio') {
      const destino = this.entregas.describirDestino(d);
      datos.push(`🛵 A domicilio${destino ? `: ${destino}` : ''}`);
    } else if (d.tipoEntrega === 'recoger') {
      datos.push(`🏪 Recoger en ${ctx.sucursal.nombre}`);
    }
    if (d.formaPago === 'transferencia') datos.push('💳 Transferencia');
    if (d.formaPago === 'efectivo') {
      datos.push(
        d.pagaCon !== undefined && resumen.cambio !== null
          ? `💵 Efectivo, pagas con ${formatearDinero(d.pagaCon)} → cambio ${formatearDinero(resumen.cambio)}`
          : '💵 Efectivo',
      );
    }
    return [
      '🧾 *Resumen de tu pedido*',
      '',
      textoLineas(resumen),
      '',
      textoTotales(resumen, envio),
      ...(datos.length ? ['', ...datos] : []),
    ].join('\n');
  }

  // ── guardar_datos_cliente ──
  private guardarDatos(ctx: ContextoTurno, a: z.infer<(typeof argumentos)['guardar_datos_cliente']>): Resultado {
    const d = ctx.datos;
    if (a.nombre) d.nombre = a.nombre;
    if (a.tipo_entrega) d.tipoEntrega = a.tipo_entrega;
    if (a.direccion) d.direccion = a.direccion;
    if (a.referencias) d.referencias = a.referencias;
    // Recién eligió transferencia: el código le manda los datos bancarios (Claude no los escribe).
    const datosBancariosEnviados =
      a.forma_pago === 'transferencia' && d.formaPago !== 'transferencia' && this.mandarDatosBancarios(ctx);
    if (a.forma_pago) {
      d.formaPago = a.forma_pago;
      if (a.forma_pago === 'transferencia') d.pagaCon = undefined;
    }
    if (a.paga_con !== undefined) d.pagaCon = aCentavos(a.paga_con);

    const resumen = this.resumen(ctx);
    const pedirUbicacion = d.tipoEntrega === 'domicilio' && !d.ubicacion && !d.direccion;
    // Recién eligió domicilio: el código le manda el botón para compartir su ubicación y el turno termina ahí.
    if (pedirUbicacion && a.tipo_entrega === 'domicilio' && !ctx.preguntaEnviada) {
      ctx.preguntaEnviada = true;
      this.enviar(
        ctx,
        {
          tipo: 'pedir_ubicacion',
          texto:
            '📍 ¿A dónde te lo llevamos? Toca el botón para compartir tu ubicación.\n' +
            'Si prefieres, escríbeme tu dirección con referencias (color de la casa, entre qué calles).',
        },
        '[Se le pidió su ubicación con el botón "Enviar ubicación"]',
      );
      return {
        ok: true,
        datos_guardados: { nombre: d.nombre, tipo_entrega: d.tipoEntrega },
        enviado_al_cliente: true,
        nota: 'El cliente ya ve el botón para mandar su ubicación; no escribas nada más.',
        fin_del_turno: true,
      };
    }
    return {
      ok: true,
      datos_guardados: {
        nombre: d.nombre,
        tipo_entrega: d.tipoEntrega,
        ubicacion_pin: d.ubicacion ? 'recibida' : undefined,
        direccion: d.direccion,
        referencias: d.referencias,
        forma_pago: d.formaPago,
        paga_con: d.pagaCon !== undefined ? formatearDinero(d.pagaCon) : undefined,
      },
      total_actual: ctx.carrito.length ? formatearDinero(resumen.total) : undefined,
      cambio: resumen.cambio !== null ? formatearDinero(resumen.cambio) : undefined,
      faltan_para_confirmar: resumen.faltantes,
      datos_bancarios: datosBancariosEnviados
        ? 'El sistema ya le mandó los datos para transferir y le pidió el comprobante; no los repitas.'
        : undefined,
      sugerencia: pedirUbicacion
        ? 'Pídele que comparta su ubicación de WhatsApp (📎 → Ubicación). Si no puede, que escriba su dirección con referencias.'
        : undefined,
    };
  }

  // ── confirmar_pedido ──
  private async confirmarPedido(ctx: ContextoTurno): Promise<Resultado> {
    if (!ctx.abierto) {
      return { ok: false, error: `La sucursal está cerrada. Horario: ${ctx.sucursal.horarioTexto}. No se pueden tomar pedidos.` };
    }
    const resumen = this.resumen(ctx);
    if (resumen.faltantes.length > 0) {
      return { ok: false, error: 'Faltan datos para confirmar.', faltan: resumen.faltantes };
    }
    if (ctx.datos.firmaResumen !== firmarResumen(ctx.carrito, ctx.datos, resumen)) {
      return {
        ok: false,
        error: 'El cliente no ha visto el resumen final (o cambió algo después). Llama a ver_carrito y pide que confirme.',
      };
    }

    const { folio, comprobantes } = await this.pedidos.crear({
      restauranteId: ctx.restaurante.id,
      sucursalId: ctx.sucursal.id,
      conversacionId: ctx.conversacionId,
      canal: ctx.canal,
      carrito: ctx.carrito,
      datos: ctx.datos,
      resumen,
    });
    this.logger.log(`Pedido #${folio} creado (${ctx.restaurante.slug}, ${formatearDinero(resumen.total)})`);

    const entrega =
      ctx.datos.tipoEntrega === 'domicilio'
        ? 'Te avisamos cuando vaya en camino 🛵'
        : `Te avisamos cuando esté listo para recoger en ${ctx.sucursal.nombre} 🏪`;
    const partes = [`✅ *¡Pedido confirmado!*\nFolio: *#${folio}*\nTotal: *${formatearDinero(resumen.total)}*`];
    if (ctx.datos.formaPago === 'transferencia' && comprobantes === 0) {
      const banco = this.pagos.datosTransferencia(ctx.restaurante);
      partes.push(
        banco ? this.pagos.textoDatosTransferencia(banco, resumen.total) : '💳 En un momento te compartimos los datos para transferir.',
        '📸 Cuando transfieras, mándame aquí la captura o foto de tu comprobante para validar tu pago y pasar tu pedido a cocina.',
        entrega,
      );
    } else {
      if (comprobantes > 0) partes.push('🧾 Ya tengo tu comprobante; el equipo lo revisa en un momento.');
      partes.push(`Ya lo estamos preparando. ${entrega}`);
    }
    this.enviar(ctx, partes.join('\n\n'), `[Pedido confirmado con folio #${folio}]`);

    // Carrito nuevo para el siguiente pedido; se conservan nombre y forma de entrega.
    ctx.carrito.splice(0, ctx.carrito.length);
    ctx.datos.formaPago = undefined;
    ctx.datos.pagaCon = undefined;
    ctx.datos.firmaResumen = undefined;
    return { ok: true, folio, nota: 'El cliente ya recibió la confirmación con folio y total. Despídete en una línea.' };
  }

  // ── Datos bancarios (transferencia) ──

  /** Manda los datos para transferir y pide el comprobante. Devuelve false si el restaurante no tiene datos bancarios. */
  private mandarDatosBancarios(ctx: ContextoTurno): boolean {
    const banco = this.pagos.datosTransferencia(ctx.restaurante);
    if (!banco) return false;
    this.enviar(
      ctx,
      `${this.pagos.textoDatosTransferencia(banco)}\n\nAl confirmar tu pedido te digo el total exacto. ` +
        'Cuando transfieras, mándame aquí la captura o foto de tu comprobante 🧾',
      '[Se le mandaron los datos bancarios para transferir y se le pidió el comprobante]',
    );
    return true;
  }

  private enviarDatosBancarios(ctx: ContextoTurno): Resultado {
    if (!this.mandarDatosBancarios(ctx)) {
      return {
        ok: false,
        error: 'El restaurante no tiene datos bancarios registrados. Dile que el equipo se los comparte y usa hablar_con_persona.',
      };
    }
    return { ok: true, enviado_al_cliente: true, nota: 'El cliente ya tiene los datos bancarios; no los repitas.' };
  }

  // ── hablar_con_persona ──
  private hablarConPersona(ctx: ContextoTurno, a: { motivo?: string }): Resultado {
    ctx.estado = 'esperando_persona';
    this.logger.warn(`Cliente pide hablar con una persona (${ctx.restaurante.slug}, conv ${ctx.conversacionId}): ${a.motivo ?? ''}`);
    this.enviar(
      ctx,
      `Listo, ya le avisé al equipo de ${ctx.restaurante.nombre} 🙋‍♀️ En un momento te atiende una persona.`,
      '[Se avisó al equipo para que lo atienda una persona]',
    );
    return { ok: true, nota: 'El cliente ya fue avisado. No escribas nada más.', fin_del_turno: true };
  }
}

// ───────────────────────────── Listas de WhatsApp ─────────────────────────────

type Fila = RespuestaLista['secciones'][number]['filas'][number];

/** Renglón de lista respetando los límites de WhatsApp: si el título no cabe, va completo en la descripción. */
function fila(id: string, titulo: string, descripcion?: string): Fila {
  const cabe = titulo.length <= LIMITES.tituloFila;
  const desc = cabe ? descripcion : [titulo, descripcion].filter(Boolean).join(' · ');
  return {
    id,
    titulo: recortar(titulo, LIMITES.tituloFila),
    ...(desc ? { descripcion: recortar(desc, LIMITES.descripcionFila) } : {}),
  };
}

/**
 * Página de una lista. Si todo cabe (10 renglones menos los fijos), va en una sola;
 * si no, se deja un renglón libre para "Ver más".
 */
function paginar<T>(todos: readonly T[], pagina: number, filasFijas: number) {
  const espacio = LIMITES.filasLista - filasFijas;
  if (todos.length <= espacio) return { items: todos.slice(), pagina: 1, paginas: 1, haySiguiente: false };
  const porPagina = espacio - 1;
  const paginas = Math.ceil(todos.length / porPagina);
  const p = Math.min(Math.max(1, Math.trunc(pagina) || 1), paginas);
  return { items: todos.slice((p - 1) * porPagina, p * porPagina), pagina: p, paginas, haySiguiente: p < paginas };
}
