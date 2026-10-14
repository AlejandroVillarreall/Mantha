import { Injectable, NotFoundException } from '@nestjs/common';
import { Restaurante } from '@prisma/client';
import { z } from 'zod';
import { Centavos, formatearDinero } from '../common/dinero';
import { PrismaService } from '../prisma/prisma.service';

/** Datos bancarios del restaurante (columna datos_transferencia; se cargan desde el JSON del menú). */
const datosTransferenciaSchema = z.object({
  banco: z.string().min(1),
  titular: z.string().min(1),
  clabe: z.string().optional(),
  cuenta: z.string().optional(),
  tarjeta: z.string().optional(),
});
export type DatosTransferencia = z.infer<typeof datosTransferenciaSchema>;

/** Un comprobante que llegue hasta este tiempo después de confirmar se liga a ese pedido. */
const VENTANA_COMPROBANTE_MS = 24 * 60 * 60 * 1000;

export interface ComprobanteNuevo {
  restauranteId: string;
  conversacionId: string;
  mime: string;
  datos: Buffer;
  nombreArchivo?: string;
}

/**
 * Pagos por transferencia: los datos bancarios que se le mandan al cliente y los comprobantes que manda él.
 * El código arma estos textos; Claude nunca escribe datos bancarios.
 */
@Injectable()
export class PagosService {
  constructor(private readonly prisma: PrismaService) {}

  datosTransferencia(restaurante: Restaurante): DatosTransferencia | null {
    const r = datosTransferenciaSchema.safeParse(restaurante.datosTransferencia);
    return r.success ? r.data : null;
  }

  /** Datos para transferir, uno por renglón. Con monto, lo pone hasta arriba. */
  textoDatosTransferencia(d: DatosTransferencia, monto?: Centavos): string {
    return [
      monto !== undefined ? `💳 Transfiere *${formatearDinero(monto)}* a:` : '💳 *Datos para transferencia*',
      `🏦 Banco: ${d.banco}`,
      `👤 A nombre de: ${d.titular}`,
      ...(d.clabe ? [`🔢 CLABE: ${d.clabe}`] : []),
      ...(d.cuenta ? [`🔢 Cuenta: ${d.cuenta}`] : []),
      ...(d.tarjeta ? [`💳 Tarjeta: ${d.tarjeta}`] : []),
    ].join('\n');
  }

  /**
   * Guarda un comprobante. Si la conversación tiene un pedido reciente por transferencia, se liga a él
   * y devuelve su folio; si no, queda pendiente y se liga al confirmar (folio null).
   */
  async guardarComprobante(c: ComprobanteNuevo): Promise<{ folio: number | null }> {
    const pedido = await this.prisma.pedido.findFirst({
      where: {
        conversacionId: c.conversacionId,
        formaPago: 'transferencia',
        estado: { not: 'cancelado' },
        createdAt: { gte: new Date(Date.now() - VENTANA_COMPROBANTE_MS) },
      },
      orderBy: { createdAt: 'desc' },
      select: { id: true, folio: true },
    });
    await this.prisma.comprobantePago.create({
      data: {
        restauranteId: c.restauranteId,
        conversacionId: c.conversacionId,
        pedidoId: pedido?.id ?? null,
        mime: c.mime,
        nombreArchivo: c.nombreArchivo ?? null,
        datos: c.datos,
      },
    });
    return { folio: pedido?.folio ?? null };
  }

  /** El archivo de un comprobante, para verlo en el panel. */
  async archivo(restauranteId: string, pedidoId: string, id: string) {
    const comprobante = await this.prisma.comprobantePago.findFirst({
      where: { id, pedidoId, restauranteId },
      select: { mime: true, nombreArchivo: true, datos: true },
    });
    if (!comprobante) throw new NotFoundException('No existe ese comprobante');
    return comprobante;
  }
}
