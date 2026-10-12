import { createHash } from 'node:crypto';
import { Centavos, formatearDinero } from '../common/dinero';
import { DatosCliente, ItemCarrito } from '../conversaciones/estado';

/**
 * Cálculo del pedido. Aquí (y solo aquí) se calculan importes, subtotal, envío, total y cambio.
 * Claude nunca hace cuentas: recibe estos resultados ya calculados.
 */

export interface Resumen {
  lineas: { item: ItemCarrito; importe: Centavos }[];
  subtotal: Centavos;
  envio: Centavos;
  total: Centavos;
  cambio: Centavos | null;
  /** Lo que falta para poder confirmar (vacío = se puede confirmar). */
  faltantes: string[];
}

export function importeItem(item: ItemCarrito): Centavos {
  const extras = item.extras.reduce((suma, e) => suma + e.precio, 0);
  return (item.precioUnitario + extras) * item.cantidad;
}

export function calcularResumen(
  carrito: ItemCarrito[],
  datos: DatosCliente,
  envio: Centavos,
  faltantesEntrega: string[],
): Resumen {
  const lineas = carrito.map((item) => ({ item, importe: importeItem(item) }));
  const subtotal = lineas.reduce((suma, l) => suma + l.importe, 0);
  const total = subtotal + envio;

  const faltantes: string[] = [];
  if (carrito.length === 0) faltantes.push('productos (el carrito está vacío)');
  if (!datos.nombre) faltantes.push('nombre del cliente');
  if (!datos.tipoEntrega) faltantes.push('si es a domicilio o para recoger');
  faltantes.push(...faltantesEntrega);
  if (!datos.formaPago) faltantes.push('forma de pago (efectivo o transferencia)');

  let cambio: Centavos | null = null;
  if (datos.formaPago === 'efectivo') {
    if (datos.pagaCon === undefined) faltantes.push('con cuánto va a pagar en efectivo');
    else if (carrito.length > 0 && datos.pagaCon < total) {
      faltantes.push(`con cuánto va a pagar: ${formatearDinero(datos.pagaCon)} no alcanza para el total de ${formatearDinero(total)}`);
    } else cambio = datos.pagaCon - total;
  }

  return { lineas, subtotal, envio, total, cambio, faltantes };
}

/** Identifica el estado exacto que vio el cliente: si cambia algo, la firma cambia. */
export function firmarResumen(carrito: ItemCarrito[], datos: DatosCliente, resumen: Resumen): string {
  const { firmaResumen: _omitida, ...resto } = datos;
  const contenido = JSON.stringify({ carrito, datos: resto, total: resumen.total, envio: resumen.envio });
  return createHash('sha256').update(contenido).digest('hex').slice(0, 16);
}

/** Renglones del carrito en formato de WhatsApp (*negritas*). */
export function textoLineas(resumen: Resumen): string {
  return resumen.lineas
    .map(({ item, importe }) => {
      const detalle = [
        ...item.opciones.map((o) => `   • ${o.grupo}: ${o.opcion}`),
        ...item.extras.map((e) => `   • + ${e.nombre} (${formatearDinero(e.precio)}${item.cantidad > 1 ? ' c/u' : ''})`),
        ...(item.notas ? [`   • Nota: ${item.notas}`] : []),
      ];
      return [`${item.cantidad} × ${item.nombre} — ${formatearDinero(importe)}`, ...detalle].join('\n');
    })
    .join('\n');
}

export function textoTotales(resumen: Resumen, avisoEnvio: string | null): string {
  const renglones = [`Subtotal: ${formatearDinero(resumen.subtotal)}`];
  if (avisoEnvio !== null) renglones.push(`Envío: ${formatearDinero(resumen.envio)}`);
  renglones.push(`*Total: ${formatearDinero(resumen.total)}*`);
  if (avisoEnvio) renglones.push(`_${avisoEnvio}_`);
  return renglones.join('\n');
}
