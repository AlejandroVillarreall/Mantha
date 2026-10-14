import { Injectable } from '@nestjs/common';
import { EstadoPedido, Restaurante } from '@prisma/client';
import { z } from 'zod';
import { Centavos, aCentavos, formatearDinero } from '../common/dinero';
import { EntregasService } from '../entregas/entregas.service';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { PedidoPanel, PedidosService } from '../pedidos/pedidos.service';

/** Orden normal de un pedido; sirve para avisar solo cuando avanza (no si la cocina se regresa por error). */
const ORDEN: EstadoPedido[] = ['nuevo', 'en_preparacion', 'listo_o_en_camino', 'entregado'];

const opcionesSchema = z.array(z.object({ grupo: z.string(), opcion: z.string() }));
const extrasSchema = z.array(z.object({ nombre: z.string() }));

/** Pedido tal como lo muestra el panel. El dinero va en centavos. */
export interface PedidoVista {
  id: string;
  folio: number;
  estado: EstadoPedido;
  canal: string;
  creado: string;
  sucursal: string;
  cliente: { nombre: string; telefono: string | null };
  tipoEntrega: 'domicilio' | 'recoger';
  items: { cantidad: number; nombre: string; opciones: string[]; extras: string[]; notas: string | null; importe: Centavos }[];
  subtotal: Centavos;
  envio: Centavos;
  total: Centavos;
  formaPago: 'efectivo' | 'transferencia';
  pagaCon: Centavos | null;
  cambio: Centavos | null;
  /** Comprobantes de transferencia que mandó el cliente (el archivo se pide aparte). */
  comprobantes: { id: string; mime: string; recibido: string }[];
  /** Paga en efectivo con un billete que ya no alcanza (p. ej. después de subir el envío). */
  noAlcanza: boolean;
  entrega: {
    maps: string | null;
    direccion: string | null;
    referencias: string | null;
    enviadoAFlotilla: string | null;
  } | null;
  flotilla: { texto: string; link: string } | null;
  /** Hay conversación por la cual avisarle al cliente. */
  puedeAvisar: boolean;
}

@Injectable()
export class PanelService {
  constructor(
    private readonly pedidos: PedidosService,
    private readonly entregas: EntregasService,
    private readonly notificaciones: NotificacionesService,
  ) {}

  async listar(restaurante: Restaurante): Promise<PedidoVista[]> {
    const pedidos = await this.pedidos.listarParaPanel(restaurante.id);
    return pedidos.map((p) => this.vista(restaurante, p));
  }

  async cambiarEstado(restaurante: Restaurante, id: string, estado: EstadoPedido) {
    const { pedido, anterior } = await this.pedidos.cambiarEstado(restaurante.id, id, estado);
    const avanza = ORDEN.indexOf(estado) > ORDEN.indexOf(anterior);
    const texto = avanza ? this.textoAvisoEstado(pedido) : null;
    const avisado = texto ? await this.avisar(restaurante, pedido, texto) : null;
    return { pedido: this.vista(restaurante, pedido), avisado };
  }

  async cambiarEnvio(restaurante: Restaurante, id: string, envio: Centavos) {
    const antes = await this.pedidos.obtenerParaPanel(restaurante.id, id);
    const pedido = await this.pedidos.cambiarEnvio(restaurante.id, id, envio);
    const cambio = aCentavos(antes.costoEnvio) !== envio;
    const avisado = cambio ? await this.avisar(restaurante, pedido, this.textoAvisoEnvio(pedido)) : null;
    return { pedido: this.vista(restaurante, pedido), avisado };
  }

  async marcarEnviadoAFlotilla(restaurante: Restaurante, id: string) {
    const pedido = await this.pedidos.marcarEnviadoAFlotilla(restaurante.id, id);
    return { pedido: this.vista(restaurante, pedido) };
  }

  // ── Avisos al cliente ──

  private async avisar(restaurante: Restaurante, pedido: PedidoPanel, texto: string): Promise<boolean> {
    const c = pedido.conversacion;
    if (!c) return false;
    return this.notificaciones.avisar({
      restauranteId: restaurante.id,
      canal: c.canal,
      clienteId: c.clienteId,
      conversacionId: c.id,
      texto,
    });
  }

  private textoAvisoEstado(p: PedidoPanel): string | null {
    const folio = `#${p.folio}`;
    if (p.estado === 'en_preparacion') return `👨‍🍳 ¡Ya estamos preparando tu pedido ${folio}!`;
    if (p.estado !== 'listo_o_en_camino') return null;
    if (p.tipoEntrega === 'recoger') return `✅ ¡Tu pedido ${folio} está listo! Ya puedes pasar por él a ${p.sucursal.nombre}.`;

    let pago = '';
    if (p.formaPago === 'efectivo') {
      pago =
        p.cambio !== null
          ? ` Total a pagar: *${dinero(p.total)}*; el repartidor lleva tu cambio de ${dinero(p.cambio)}.`
          : ` Total a pagar: *${dinero(p.total)}*.`;
    }
    return `🛵 ¡Tu pedido ${folio} ya va en camino!${pago}`;
  }

  private textoAvisoEnvio(p: PedidoPanel): string {
    let pago = '';
    if (p.formaPago === 'efectivo' && p.pagaCon !== null) {
      pago =
        p.cambio !== null
          ? ` Pagas con ${dinero(p.pagaCon)}, tu cambio es de ${dinero(p.cambio)}.`
          : ` Con ${dinero(p.pagaCon)} ya no alcanza; ten listos ${dinero(p.total)}, por favor.`;
    }
    return `ℹ️ El envío de tu pedido #${p.folio} quedó en ${dinero(p.costoEnvio)} por tu zona. Tu nuevo total es *${dinero(p.total)}*.${pago}`;
  }

  // ── Vista ──

  private vista(restaurante: Restaurante, p: PedidoPanel): PedidoVista {
    const total = aCentavos(p.total);
    const envio = aCentavos(p.costoEnvio);
    const pagaCon = p.pagaCon !== null ? aCentavos(p.pagaCon) : null;
    const cambio = p.cambio !== null ? aCentavos(p.cambio) : null;
    const e = p.entrega;
    const tieneUbicacion = e?.latitud != null && e.longitud != null;

    let flotilla: PedidoVista['flotilla'] = null;
    if (p.tipoEntrega === 'domicilio') {
      const texto = this.entregas.mensajeFlotilla({
        folio: p.folio,
        restaurante: restaurante.nombre,
        clienteNombre: p.clienteNombre,
        clienteTelefono: p.clienteTelefono,
        latitud: e?.latitud ?? null,
        longitud: e?.longitud ?? null,
        direccion: e?.direccion ?? null,
        referencias: e?.referencias ?? null,
        total,
        envio,
        formaPago: p.formaPago,
        pagaCon,
        cambio,
        comprobante: p.comprobantes.length > 0,
        productos: p.items.reduce((suma, i) => suma + i.cantidad, 0),
      });
      flotilla = { texto, link: this.entregas.linkWhatsapp(texto) };
    }

    return {
      id: p.id,
      folio: p.folio,
      estado: p.estado,
      canal: p.canal,
      creado: p.createdAt.toISOString(),
      sucursal: p.sucursal.nombre,
      cliente: { nombre: p.clienteNombre, telefono: p.clienteTelefono },
      tipoEntrega: p.tipoEntrega,
      items: p.items.map((i) => {
        const opciones = opcionesSchema.safeParse(i.opciones);
        const extras = extrasSchema.safeParse(i.extras);
        return {
          cantidad: i.cantidad,
          nombre: i.nombre,
          opciones: opciones.success ? opciones.data.map((o) => `${o.grupo}: ${o.opcion}`) : [],
          extras: extras.success ? extras.data.map((x) => x.nombre) : [],
          notas: i.notas,
          importe: aCentavos(i.importe),
        };
      }),
      subtotal: aCentavos(p.subtotal),
      envio,
      total,
      formaPago: p.formaPago,
      pagaCon,
      cambio,
      comprobantes: p.comprobantes.map((c) => ({ id: c.id, mime: c.mime, recibido: c.createdAt.toISOString() })),
      noAlcanza: p.formaPago === 'efectivo' && pagaCon !== null && pagaCon < total,
      entrega:
        p.tipoEntrega === 'domicilio'
          ? {
              maps: tieneUbicacion ? this.entregas.linkMaps(e!.latitud!, e!.longitud!) : null,
              direccion: e?.direccion ?? null,
              referencias: e?.referencias ?? null,
              enviadoAFlotilla: e?.enviadoAFlotillaAt?.toISOString() ?? null,
            }
          : null,
      flotilla,
      puedeAvisar: p.conversacion !== null,
    };
  }
}

function dinero(valor: Parameters<typeof aCentavos>[0]): string {
  return formatearDinero(aCentavos(valor));
}
