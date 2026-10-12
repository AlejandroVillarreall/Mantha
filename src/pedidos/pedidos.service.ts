import { Injectable } from '@nestjs/common';
import { Canal } from '@prisma/client';
import { aDecimal } from '../common/dinero';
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

@Injectable()
export class PedidosService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly entregas: EntregasService,
  ) {}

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
      include: { items: true, entrega: true, sucursal: true },
      orderBy: { createdAt: 'desc' },
      take: limite,
    });
    const linkMaps = (lat: number, lng: number) => this.entregas.linkMaps(lat, lng);
    return pedidos.map((p) => ({ folio: p.folio, estado: p.estado, texto: textoComanda(p, restaurante.zonaHoraria, linkMaps) }));
  }

  /** Crea el pedido con el siguiente folio del restaurante y estado "nuevo". Devuelve el folio. */
  async crear(p: NuevoPedido): Promise<{ id: string; folio: number }> {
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
      return pedido;
    });
  }
}
