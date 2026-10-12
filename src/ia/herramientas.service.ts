import { randomBytes } from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { buscar } from '../common/busqueda';
import { aCentavos, formatearDinero } from '../common/dinero';
import { ItemCarrito } from '../conversaciones/estado';
import { EntregasService } from '../entregas/entregas.service';
import { ProductoCatalogo } from '../menu/catalogo';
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
  mostrar_productos: z.object({ categoria: texto() }),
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
  ver_carrito: z.object({}),
  guardar_datos_cliente: z.object({
    nombre: z.string().trim().min(1).max(100).optional(),
    tipo_entrega: z.enum(['domicilio', 'recoger']).optional(),
    direccion: z.string().trim().min(3).max(300).optional(),
    referencias: z.string().trim().min(1).max(300).optional(),
    forma_pago: z.enum(['efectivo', 'transferencia']).optional(),
    paga_con: z.number().positive().max(100_000).optional(),
  }),
  confirmar_pedido: z.object({}),
  hablar_con_persona: z.object({ motivo: z.string().trim().max(300).optional() }),
} as const;

type NombreHerramienta = keyof typeof argumentos;

// ─────────────────────────── Definiciones para Claude ───────────────────────────

export const DEFINICIONES_HERRAMIENTAS: Anthropic.Tool[] = [
  {
    name: 'mostrar_categorias',
    description:
      'Envía al cliente la lista de categorías del menú. Úsala cuando pida ver el menú o no sepa qué pedir.',
    input_schema: { type: 'object', properties: {} },
  },
  {
    name: 'mostrar_productos',
    description:
      'Envía al cliente los productos de una categoría con sus precios. También te devuelve descripciones, opciones y extras de cada producto.',
    input_schema: {
      type: 'object',
      properties: { categoria: { type: 'string', description: 'Nombre de la categoría, como la escribió el cliente' } },
      required: ['categoria'],
    },
  },
  {
    name: 'agregar_producto',
    description:
      'Agrega un producto al carrito. Busca el nombre aproximado en el menú. Si el producto tiene grupos de opciones obligatorios ' +
      '(salsa, proteína, relleno, bebida…), primero pregúntale al cliente y pásalos en "opciones"; si falta alguno la herramienta ' +
      'te dirá cuáles y no agregará nada. Llama una vez por cada producto distinto.',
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
        notas: { type: 'string', description: 'Indicaciones sin costo, p. ej. "sin pepino"' },
      },
      required: ['nombre'],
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

/** Resultado que ve Claude. "ok: false" lleva un error claro para que corrija o le pregunte al cliente. */
type Resultado = Record<string, unknown> & { ok: boolean };

@Injectable()
export class HerramientasService {
  private readonly logger = new Logger(HerramientasService.name);

  constructor(
    private readonly entregas: EntregasService,
    private readonly pedidos: PedidosService,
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
      case 'mostrar_productos':
        return this.mostrarProductos(ctx, a as z.infer<(typeof argumentos)['mostrar_productos']>);
      case 'agregar_producto':
        return this.agregarProducto(ctx, a as z.infer<(typeof argumentos)['agregar_producto']>);
      case 'quitar_producto':
        return this.quitarProducto(ctx, a as z.infer<(typeof argumentos)['quitar_producto']>);
      case 'ver_carrito':
        return this.verCarrito(ctx);
      case 'guardar_datos_cliente':
        return this.guardarDatos(ctx, a as z.infer<(typeof argumentos)['guardar_datos_cliente']>);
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

  private enviar(ctx: ContextoTurno, texto: string, paraHistorial: string): void {
    ctx.salida.push({ respuesta: { tipo: 'texto', texto }, paraHistorial });
  }

  // ── mostrar_categorias ──
  private mostrarCategorias(ctx: ContextoTurno): Resultado {
    const nombres = ctx.catalogo.categorias.map((c) => c.nombre);
    this.enviar(
      ctx,
      `📋 *Menú de ${ctx.restaurante.nombre}*\n\n${nombres.map((n) => `• ${n}`).join('\n')}\n\n¿Qué categoría quieres ver?`,
      '[Se le mostraron las categorías del menú]',
    );
    return { ok: true, enviado_al_cliente: true, categorias: nombres, nota: 'El cliente ya ve la lista; no la repitas.' };
  }

  // ── mostrar_productos ──
  private mostrarProductos(ctx: ContextoTurno, a: { categoria: string }): Resultado {
    const r = buscar(a.categoria, ctx.catalogo.categorias, (c) => c.nombre);
    const categoria = r.encontrado;
    if (!categoria) {
      return {
        ok: false,
        error: `No encontré la categoría "${a.categoria}"`,
        categorias_disponibles: ctx.catalogo.categorias.map((c) => c.nombre),
      };
    }
    const lista = categoria.productos.map((p) => `• ${p.nombre} — ${formatearDinero(p.precio)}`).join('\n');
    const pie = categoria.esRollo ? '\n\n_Puedes agregarle extras a tu rollo (tampico, gratinado, aguacate…)._' : '';
    this.enviar(ctx, `🍣 *${categoria.nombre}*\n\n${lista}${pie}`, `[Se le mostraron los productos de ${categoria.nombre}]`);
    return {
      ok: true,
      enviado_al_cliente: true,
      nota: 'El cliente ya ve la lista con precios; no la repitas. Usa estos datos solo para responder dudas.',
      categoria: categoria.nombre,
      productos: categoria.productos.map((p) => this.describirProducto(p)),
    };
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
    const faltan: { grupo: string; opciones: string[] }[] = [];
    for (const grupo of producto.grupos) {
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
      else if (grupo.obligatorio) faltan.push({ grupo: grupo.nombre, opciones: grupo.opciones });
    }
    if (pendientes.length > 0) {
      return {
        ok: false,
        error: `Opción no válida para ${producto.nombre}: ${pendientes.map((p) => `"${p.opcion}"`).join(', ')}`,
        opciones_validas: producto.grupos.map((g) => ({ grupo: g.nombre, opciones: g.opciones })),
      };
    }
    if (faltan.length > 0) {
      return {
        ok: false,
        error: `No se agregó. Antes pregúntale al cliente: ${faltan.map((f) => f.grupo).join(' y ')}.`,
        producto: producto.nombre,
        faltan_opciones: faltan,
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
    if (ctx.carrito.length === 0) return { ok: false, error: 'El carrito está vacío.' };
    let item: ItemCarrito | undefined;
    if (a.id_renglon) item = ctx.carrito.find((i) => i.id === a.id_renglon);
    if (!item && a.nombre) {
      const candidatos = ctx.carrito.filter((i) => buscar(a.nombre!, [i], (x) => x.nombre).encontrado);
      if (candidatos.length > 1) {
        return {
          ok: false,
          error: `Hay varios renglones de "${a.nombre}"; pregunta cuál quitar y usa id_renglon.`,
          renglones: candidatos.map((i) => this.describirRenglon(i)),
        };
      }
      item = candidatos[0] ?? buscar(a.nombre, ctx.carrito, (x) => x.nombre).encontrado ?? undefined;
    }
    if (!item) {
      return { ok: false, error: 'Ese producto no está en el carrito.', carrito: ctx.carrito.map((i) => this.describirRenglon(i)) };
    }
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
    this.enviar(ctx, this.textoResumen(ctx, resumen), '[Se le mostró el resumen del pedido con el total]');

    const completo = resumen.faltantes.length === 0;
    ctx.datos.firmaResumen = completo ? firmarResumen(ctx.carrito, ctx.datos, resumen) : undefined;
    return {
      ok: true,
      enviado_al_cliente: true,
      total: formatearDinero(resumen.total),
      faltan: resumen.faltantes,
      nota: completo
        ? 'El cliente ya ve el resumen completo. No repitas productos, total, envío ni cambio: responde solo una línea preguntando si confirma el pedido.'
        : 'El cliente ya ve el resumen. No lo repitas: pídele lo que falta, de uno en uno.',
    };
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
    if (a.forma_pago) {
      d.formaPago = a.forma_pago;
      if (a.forma_pago === 'transferencia') d.pagaCon = undefined;
    }
    if (a.paga_con !== undefined) d.pagaCon = aCentavos(a.paga_con);

    const resumen = this.resumen(ctx);
    const pedirUbicacion = d.tipoEntrega === 'domicilio' && !d.ubicacion && !d.direccion;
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

    const { folio } = await this.pedidos.crear({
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
    this.enviar(
      ctx,
      `✅ *¡Pedido confirmado!*\nFolio: *#${folio}*\nTotal: *${formatearDinero(resumen.total)}*\n\nYa lo estamos preparando. ${entrega}`,
      `[Pedido confirmado con folio #${folio}]`,
    );

    // Carrito nuevo para el siguiente pedido; se conservan nombre y forma de entrega.
    ctx.carrito.splice(0, ctx.carrito.length);
    ctx.datos.formaPago = undefined;
    ctx.datos.pagaCon = undefined;
    ctx.datos.firmaResumen = undefined;
    return { ok: true, folio, nota: 'El cliente ya recibió la confirmación con folio y total. Despídete en una línea.' };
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
    return { ok: true, nota: 'El cliente ya fue avisado. No escribas nada más.' };
  }
}
