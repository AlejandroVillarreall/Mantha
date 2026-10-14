import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { aCentavos, formatearDinero } from '../common/dinero';

/**
 * Comanda: el pedido como lo ve la cocina. Se arma a partir del pedido ya guardado
 * (no del carrito), así que muestra exactamente lo que quedó en la base de datos.
 * La usan el chat de prueba y, en la fase 3, el panel de cocina.
 */

export type PedidoConDetalle = Prisma.PedidoGetPayload<{
  include: { items: true; entrega: true; sucursal: true; _count: { select: { comprobantes: true } } };
}>;

const opcionesSchema = z.array(z.object({ grupo: z.string(), opcion: z.string() }));
const extrasSchema = z.array(z.object({ nombre: z.string() }));

const CANAL: Record<PedidoConDetalle['canal'], string> = { whatsapp: 'WhatsApp', chat_prueba: 'Chat de prueba' };

export function textoComanda(pedido: PedidoConDetalle, zonaHoraria: string, linkMaps: (lat: number, lng: number) => string): string {
  const dinero = (d: Prisma.Decimal) => formatearDinero(aCentavos(d));
  const fecha = new Intl.DateTimeFormat('es-MX', {
    timeZone: zonaHoraria,
    day: '2-digit',
    month: '2-digit',
    hour: 'numeric',
    minute: '2-digit',
  }).format(pedido.createdAt);

  const items = pedido.items.map((item) => {
    const opciones = opcionesSchema.safeParse(item.opciones);
    const extras = extrasSchema.safeParse(item.extras);
    return [
      `${item.cantidad} × ${item.nombre}`,
      ...(opciones.success ? opciones.data.map((o) => `   • ${o.grupo}: ${o.opcion}`) : []),
      ...(extras.success ? extras.data.map((e) => `   • + ${e.nombre}`) : []),
      ...(item.notas ? [`   • ⚠️ ${item.notas}`] : []),
    ].join('\n');
  });

  const entrega: string[] = [];
  if (pedido.tipoEntrega === 'domicilio') {
    entrega.push('🛵 A DOMICILIO');
    const e = pedido.entrega;
    if (e?.latitud != null && e.longitud != null) entrega.push(`📍 ${linkMaps(e.latitud, e.longitud)}`);
    if (e?.direccion) entrega.push(`Dirección: ${e.direccion}`);
    if (e?.referencias) entrega.push(`Referencias: ${e.referencias}`);
  } else {
    entrega.push(`🏪 RECOGE EN ${pedido.sucursal.nombre.toUpperCase()}`);
  }

  const pago =
    pedido.formaPago === 'transferencia'
      ? `Pago: transferencia · ${pedido._count.comprobantes ? '🧾 comprobante recibido' : '⏳ esperando comprobante'}`
      : `Pago: efectivo${pedido.pagaCon ? `, paga con ${dinero(pedido.pagaCon)}` : ''}${pedido.cambio ? ` → cambio ${dinero(pedido.cambio)}` : ''}`;

  const linea = '──────────────';
  return [
    `🧾 *COMANDA #${pedido.folio}* · ${pedido.sucursal.nombre}`,
    `${fecha} · ${CANAL[pedido.canal]}`,
    `Cliente: ${pedido.clienteNombre}${pedido.clienteTelefono ? ` · ${pedido.clienteTelefono}` : ''}`,
    ...entrega,
    linea,
    ...items,
    linea,
    `Subtotal: ${dinero(pedido.subtotal)}`,
    ...(pedido.tipoEntrega === 'domicilio' ? [`Envío: ${dinero(pedido.costoEnvio)}`] : []),
    `*Total: ${dinero(pedido.total)}*`,
    pago,
    ...(pedido.notas ? [`Notas: ${pedido.notas}`] : []),
  ].join('\n');
}
