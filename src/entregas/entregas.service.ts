import { Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { Centavos, aCentavos } from '../common/dinero';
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
}
