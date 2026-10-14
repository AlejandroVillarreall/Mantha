import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Centavos, aCentavos, formatearDinero } from '../common/dinero';
import { DatosCliente } from '../conversaciones/estado';

/**
 * Todo lo de reparto a domicilio vive aquí (costo de envío, ubicación, mensaje para la flotilla),
 * para poder cambiar la logística sin tocar pedidos ni el bot.
 */
@Injectable()
export class EntregasService {
  /** Costo de envío del pedido. Recoger en sucursal no cobra envío. */
  costoEnvio(restaurante: { costoEnvioDefault: Prisma.Decimal }, tipoEntrega: DatosCliente['tipoEntrega']): Centavos {
    if (tipoEntrega !== 'domicilio') return 0;
    return aCentavos(restaurante.costoEnvioDefault);
  }

  /** Aviso que acompaña al costo de envío: el monto es el de siempre, pero puede cambiar según la zona. */
  avisoEnvio(costo: string): string {
    return `El envío es de ${costo}, puede variar según tu zona.`;
  }

  linkMaps(latitud: number, longitud: number): string {
    return `https://maps.google.com/?q=${latitud},${longitud}`;
  }

  /** Qué falta para poder llevar el pedido a domicilio. */
  faltantes(datos: DatosCliente): string[] {
    if (datos.tipoEntrega !== 'domicilio') return [];
    return datos.ubicacion || datos.direccion ? [] : ['ubicación o dirección de entrega'];
  }

  /** Cómo se ve el destino en el resumen: link de Maps (si mandó pin) y/o dirección + referencias. */
  describirDestino(datos: DatosCliente): string {
    const partes: string[] = [];
    if (datos.ubicacion) partes.push(`ubicación enviada 📍`);
    if (datos.direccion) partes.push(datos.direccion);
    if (datos.referencias) partes.push(`(${datos.referencias})`);
    return partes.join(' ');
  }

  /** Mensaje para el grupo de WhatsApp de la flotilla de reparto (se manda desde el panel con un link wa.me). */
  mensajeFlotilla(d: DatosFlotilla): string {
    const destino: string[] = [];
    if (d.latitud != null && d.longitud != null) destino.push(this.linkMaps(d.latitud, d.longitud));
    if (d.direccion) destino.push(d.direccion);
    if (d.referencias) destino.push(`Ref: ${d.referencias}`);

    const pago =
      d.formaPago === 'transferencia'
        ? `transferencia (${d.comprobante ? 'ya pagado, comprobante recibido' : '⚠️ falta comprobante'})`
        : [
            'efectivo',
            ...(d.pagaCon != null ? [`paga con ${formatearDinero(d.pagaCon)}`] : []),
            ...(d.cambio != null ? [`cambio ${formatearDinero(d.cambio)}`] : []),
          ].join(', ');

    return [
      `🛵 PEDIDO #${d.folio} - ${d.restaurante}`,
      `👤 ${d.clienteNombre}${d.clienteTelefono ? ` - ${d.clienteTelefono}` : ''}`,
      `📍 ${destino.length ? destino.join(' · ') : 'sin ubicación'}`,
      d.formaPago === 'transferencia'
        ? `💰 Cobrar: nada, ya pagado (total ${formatearDinero(d.total)}, incluye envío ${formatearDinero(d.envio)})`
        : `💰 Cobrar: ${formatearDinero(d.total)} (incluye envío ${formatearDinero(d.envio)})`,
      `💳 Pago: ${pago}`,
      `📦 ${d.productos} ${d.productos === 1 ? 'producto' : 'productos'}`,
    ].join('\n');
  }

  /** Abre WhatsApp con el texto ya escrito; el encargado elige el grupo de la flotilla. */
  linkWhatsapp(texto: string): string {
    return `https://wa.me/?text=${encodeURIComponent(texto)}`;
  }
}

export interface DatosFlotilla {
  folio: number;
  restaurante: string;
  clienteNombre: string;
  clienteTelefono: string | null;
  latitud: number | null;
  longitud: number | null;
  direccion: string | null;
  referencias: string | null;
  total: Centavos;
  envio: Centavos;
  formaPago: 'efectivo' | 'transferencia';
  pagaCon: Centavos | null;
  cambio: Centavos | null;
  /** Si paga por transferencia: el cliente ya mandó su comprobante. */
  comprobante: boolean;
  /** Piezas en total (suma de cantidades). */
  productos: number;
}
