import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Canal, EstadoPedido, Prisma } from '@prisma/client';
import { Centavos, aCentavos, aDecimal } from '../common/dinero';
import { DatosCliente, ItemCarrito } from '../conversaciones/estado';
import { EntregasService } from '../entregas/entregas.service';
import { PrismaService } from '../prisma/prisma.service';
import { textoComanda } from './comanda';
import { Resumen } from './resumen';

export interface NuevoPedido {
  restauranteId: string;
  sucursalId: string;
  conversacionId: string;
  canal: Canal;
  carrito: ItemCarrito[];
  datos: DatosCliente;
  resumen: Resumen;
}

/** Lo que necesita el panel de cocina de cada pedido. */
const DETALLE_PANEL = {
  items: true,
  entrega: true,
  sucursal: { select: { nombre: true } },
  conversacion: { select: { id: true, canal: true, clienteId: true } },
  // Sin los bytes: el panel pide cada archivo aparte.
  comprobantes: { select: { id: true, mime: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
} satisfies Prisma.PedidoInclude;

export type PedidoPanel = Prisma.PedidoGetPayload<{ include: typeof DETALLE_PANEL }>;

export const ESTADOS_EN_CURSO: EstadoPedido[] = ['nuevo', 'en_preparacion', 'listo_o_en_camino'];

@Injectable()
export class PedidosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entregas: EntregasService,
  ) {}

  /** Pedidos para el panel: los que siguen en curso y los terminados en las últimas horas. */
  listarParaPanel(restauranteId: string, horasTerminados = 12): Promise<PedidoPanel[]> {
    const desde = new Date(Date.now() - horasTerminados * 60 * 60 * 1000);
    return this.prisma.pedido.findMany({
      where: { restauranteId, OR: [{ estado: { in: ESTADOS_EN_CURSO } }, { updatedAt: { gte: desde } }] },
      include: DETALLE_PANEL,
      orderBy: { folio: 'desc' },
      take: 200,
    });
  }

  async obtenerParaPanel(restauranteId: string, id: string): Promise<PedidoPanel> {
    const pedido = await this.prisma.pedido.findFirst({ where: { id, restauranteId }, include: DETALLE_PANEL });
    if (!pedido) throw new NotFoundException('No existe ese pedido');
    return pedido;
  }

  /** Cambia el estado. Devuelve el pedido actualizado y el estado que tenía antes. */
  async cambiarEstado(
    restauranteId: string,
    id: string,
    estado: EstadoPedido,
  ): Promise<{ pedido: PedidoPanel; anterior: EstadoPedido }> {
    const actual = await this.obtenerParaPanel(restauranteId, id);
    const pedido = await this.prisma.pedido.update({ where: { id: actual.id }, data: { estado }, include: DETALLE_PANEL });
    return { pedido, anterior: actual.estado };
  }

  /**
   * Ajusta el costo de envío de un pedido a domicilio y recalcula total y cambio.
   * Si con lo que paga el cliente ya no alcanza, el cambio queda vacío (el panel y el aviso lo indican).
   */
  async cambiarEnvio(restauranteId: string, id: string, envio: Centavos): Promise<PedidoPanel> {
    const actual = await this.obtenerParaPanel(restauranteId, id);
    if (actual.tipoEntrega !== 'domicilio') throw new BadRequestException('Solo los pedidos a domicilio llevan envío');
    if (!ESTADOS_EN_CURSO.includes(actual.estado)) throw new BadRequestException('El pedido ya está cerrado');

    const total = aCentavos(actual.subtotal) + envio;
    const pagaCon = actual.pagaCon !== null ? aCentavos(actual.pagaCon) : null;
    const cambio = actual.formaPago === 'efectivo' && pagaCon !== null && pagaCon >= total ? pagaCon - total : null;
    return this.prisma.pedido.update({
      where: { id: actual.id },
      data: { costoEnvio: aDecimal(envio), total: aDecimal(total), cambio: cambio !== null ? aDecimal(cambio) : null },
      include: DETALLE_PANEL,
    });
  }

  /** Marca que el pedido ya se le mandó a la flotilla de reparto. */
  async marcarEnviadoAFlotilla(restauranteId: string, id: string): Promise<PedidoPanel> {
    const actual = await this.obtenerParaPanel(restauranteId, id);
    if (!actual.entrega) throw new BadRequestException('Ese pedido no es a domicilio');
    await this.prisma.entrega.update({ where: { pedidoId: actual.id }, data: { enviadoAFlotillaAt: new Date() } });
    return this.obtenerParaPanel(restauranteId, id);
  }

  /** Comandas (vista de cocina) de los últimos pedidos de una conversación, del más reciente al más viejo. */
  async comandasDeConversacion(
    restauranteId: string,
    canal: Canal,
    clienteId: string,
    limite = 5,
  ): Promise<{ folio: number; estado: string; texto: string }[]> {
    const restaurante = await this.prisma.restaurante.findUniqueOrThrow({ where: { id: restauranteId } });
    const pedidos = await this.prisma.pedido.findMany({
      where: { restauranteId, conversacion: { canal, clienteId } },
      include: { items: true, entrega: true, sucursal: true, _count: { select: { comprobantes: true } } },
      orderBy: { createdAt: 'desc' },
      take: limite,
    });
    const linkMaps = (lat: number, lng: number) => this.entregas.linkMaps(lat, lng);
    return pedidos.map((p) => ({ folio: p.folio, estado: p.estado, texto: textoComanda(p, restaurante.zonaHoraria, linkMaps) }));
  }

  /**
   * Crea el pedido con el siguiente folio del restaurante y estado "nuevo". Si paga por transferencia,
   * se le ligan los comprobantes que el cliente mandó antes de confirmar. Devuelve el folio y cuántos comprobantes tiene.
   */
  async crear(p: NuevoPedido): Promise<{ id: string; folio: number; comprobantes: number }> {
    const { datos, resumen } = p;
    if (!datos.nombre || !datos.tipoEntrega || !datos.formaPago) {
      throw new Error('Pedido incompleto: faltan nombre, tipo de entrega o forma de pago');
    }
    const { nombre, tipoEntrega, formaPago } = datos;

    return this.prisma.$transaction(async (tx) => {
      // El incremento bloquea la fila del restaurante: dos pedidos simultáneos no pueden repetir folio.
      const { ultimoFolio: folio } = await tx.restaurante.update({
        where: { id: p.restauranteId },
        data: { ultimoFolio: { increment: 1 } },
        select: { ultimoFolio: true },
      });

      const pedido = await tx.pedido.create({
        data: {
          restauranteId: p.restauranteId,
          sucursalId: p.sucursalId,
          conversacionId: p.conversacionId,
          folio,
          canal: p.canal,
          clienteNombre: nombre,
          clienteTelefono: datos.telefono ?? null,
          tipoEntrega,
          subtotal: aDecimal(resumen.subtotal),
          costoEnvio: aDecimal(resumen.envio),
          total: aDecimal(resumen.total),
          formaPago,
          pagaCon: formaPago === 'efectivo' && datos.pagaCon !== undefined ? aDecimal(datos.pagaCon) : null,
          cambio: resumen.cambio !== null ? aDecimal(resumen.cambio) : null,
          items: {
            create: resumen.lineas.map(({ item, importe }) => ({
              productoId: item.productoId,
              nombre: item.nombre,
              cantidad: item.cantidad,
              precioUnitario: aDecimal(item.precioUnitario),
              opciones: item.opciones,
              extras: item.extras.map((e) => ({ nombre: e.nombre, precio: e.precio / 100 })),
              importe: aDecimal(importe),
              notas: item.notas ?? null,
            })),
          },
          entrega:
            tipoEntrega === 'domicilio'
              ? {
                  create: {
                    latitud: datos.ubicacion?.latitud ?? null,
                    longitud: datos.ubicacion?.longitud ?? null,
                    direccion: datos.direccion ?? null,
                    referencias: datos.referencias ?? null,
                  },
                }
              : undefined,
        },
        select: { id: true, folio: true },
      });
      const { count: comprobantes } =
        formaPago === 'transferencia'
          ? await tx.comprobantePago.updateMany({
              where: { conversacionId: p.conversacionId, pedidoId: null },
              data: { pedidoId: pedido.id },
            })
          : { count: 0 };
      return { ...pedido, comprobantes };
    });
  }
}
