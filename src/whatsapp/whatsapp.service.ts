import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { NucleoService } from '../nucleo/nucleo.service';
import { MAX_BYTES_ARCHIVO, MensajeEntrante, MIMES_ARCHIVO } from '../nucleo/tipos';
import { PrismaService } from '../prisma/prisma.service';
import { aMensajeEntrante, MensajeWhatsapp, webhookSchema } from './webhook';
import { WhatsappApiService } from './whatsapp-api.service';

/** Los ids de mensajes ya procesados se guardan este tiempo (Meta reintenta durante horas, no días). */
const RETENCION_IDS_MS = 3 * 24 * 60 * 60 * 1000;
const LIMPIEZA_CADA_MS = 60 * 60 * 1000;

function esMimeAceptado(mime: string | undefined): mime is (typeof MIMES_ARCHIVO)[number] {
  return (MIMES_ARCHIVO as readonly string[]).includes(mime?.split(';')[0]?.trim() ?? '');
}

/** Recibe lo que manda Meta al webhook, lo pasa al núcleo y contesta por la Cloud API. */
@Injectable()
export class WhatsappService {
  private readonly logger = new Logger(WhatsappService.name);
  private ultimaLimpieza = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly nucleo: NucleoService,
    private readonly api: WhatsappApiService,
  ) {}

  /** Procesa una notificación del webhook. Se llama sin esperar (Meta ya recibió su 200). */
  async procesarNotificacion(cuerpo: unknown): Promise<void> {
    const parseo = webhookSchema.safeParse(cuerpo);
    if (!parseo.success) {
      this.logger.warn('Notificación de WhatsApp con formato inesperado; se ignora.');
      return;
    }
    const tareas: Promise<void>[] = [];
    for (const entrada of parseo.data.entry) {
      for (const cambio of entrada.changes) {
        const phoneNumberId = cambio.value.metadata?.phone_number_id;
        if (cambio.field !== 'messages' || !phoneNumberId) continue;
        // De los estados (enviado, entregado, leído) solo importan los fallidos: Meta aceptó el mensaje pero no lo entregó.
        for (const estado of cambio.value.statuses ?? []) {
          if (estado.status !== 'failed') continue;
          const errores = (estado.errors ?? [])
            .map((e) => `${e.code} ${e.title ?? e.message ?? ''}${e.error_data?.details ? ` (${e.error_data.details})` : ''}`)
            .join('; ');
          this.logger.error(`WhatsApp no pudo entregar un mensaje a ${estado.recipient_id ?? '?'}: ${errores || 'sin detalle'}`);
        }
        for (const mensaje of cambio.value.messages ?? []) tareas.push(this.procesarMensaje(phoneNumberId, mensaje));
      }
    }
    await Promise.all(tareas);
    void this.limpiarIdsViejos();
  }

  private async procesarMensaje(phoneNumberId: string, m: MensajeWhatsapp): Promise<void> {
    try {
      const restaurante = await this.prisma.restaurante.findUnique({ where: { whatsappPhoneNumberId: phoneNumberId } });
      if (!restaurante) {
        this.logger.warn(`Llegó un mensaje al phone_number_id ${phoneNumberId}, que no es de ningún restaurante.`);
        return;
      }
      if (!(await this.marcarProcesado(m.id, restaurante.id))) return;

      void this.api.marcarLeido(phoneNumberId, m.id);
      const mensaje = (await this.archivo(m)) ?? aMensajeEntrante(m);
      if (!mensaje) return;

      const respuestas = await this.nucleo.procesarMensaje(restaurante.id, m.from, mensaje, 'whatsapp');
      if (respuestas.length) await this.api.enviar(phoneNumberId, m.from, respuestas);
    } catch (error) {
      this.logger.error(`Error al procesar el mensaje ${m.id} de WhatsApp`, error instanceof Error ? error.stack : error);
    }
  }

  /**
   * Foto o PDF (p. ej. un comprobante de transferencia): se descarga y va al núcleo como archivo.
   * Si no es de un tipo aceptado o no se pudo descargar, devuelve null y se trata como mensaje que Mantha no puede ver.
   */
  private async archivo(m: MensajeWhatsapp): Promise<MensajeEntrante | null> {
    const medio = m.type === 'image' ? m.image : m.type === 'document' ? m.document : undefined;
    if (!medio || !esMimeAceptado(medio.mime_type)) return null;
    const descargado = await this.api.descargarMedio(medio.id, MAX_BYTES_ARCHIVO);
    if (!descargado || !esMimeAceptado(descargado.mime)) return null;
    const nombre = m.type === 'document' ? m.document?.filename?.slice(0, 200) : undefined;
    return { tipo: 'archivo', mime: descargado.mime, datos: descargado.datos.toString('base64'), nombre };
  }

  /** Guarda el id del mensaje. Devuelve false si ya estaba (Meta lo reenvió). */
  private async marcarProcesado(id: string, restauranteId: string): Promise<boolean> {
    try {
      await this.prisma.mensajeProcesado.create({ data: { id, restauranteId } });
      return true;
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') return false;
      throw error;
    }
  }

  private async limpiarIdsViejos(): Promise<void> {
    if (Date.now() - this.ultimaLimpieza < LIMPIEZA_CADA_MS) return;
    this.ultimaLimpieza = Date.now();
    try {
      await this.prisma.mensajeProcesado.deleteMany({ where: { createdAt: { lt: new Date(Date.now() - RETENCION_IDS_MS) } } });
    } catch (error) {
      this.logger.warn(`No se pudieron limpiar los ids de mensajes viejos: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
