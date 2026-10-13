import { Injectable, Logger } from '@nestjs/common';
import { Canal } from '@prisma/client';
import { ConversacionesService } from '../conversaciones/conversaciones.service';
import { Respuesta } from '../nucleo/tipos';
import { PrismaService } from '../prisma/prisma.service';
import { WhatsappApiService } from '../whatsapp/whatsapp-api.service';

/** Mensaje que el restaurante le manda al cliente por su cuenta (no como respuesta a algo que escribió). */
export interface Aviso {
  restauranteId: string;
  canal: Canal;
  clienteId: string;
  conversacionId: string;
  texto: string;
}

/**
 * Avisos al cliente por el mismo canal por el que hizo su pedido (cambio de estado, ajuste del envío…).
 * - chat de prueba: se guardan en una bandeja en memoria que la página consulta cada pocos segundos.
 * - WhatsApp: se envían con la Cloud API desde el número del restaurante. Ojo: WhatsApp solo permite mensajes libres
 *   hasta 24 h después del último mensaje del cliente (después habría que usar plantillas aprobadas).
 * El aviso también entra al historial de la conversación, para que Claude sepa qué se le dijo al cliente.
 */
@Injectable()
export class NotificacionesService {
  private readonly logger = new Logger(NotificacionesService.name);
  private readonly bandejaChatPrueba = new Map<string, Respuesta[]>();

  constructor(
    private readonly conversaciones: ConversacionesService,
    private readonly prisma: PrismaService,
    private readonly whatsapp: WhatsappApiService,
  ) {}

  /** Devuelve true si el aviso salió (o quedó listo para salir) por el canal del cliente. */
  async avisar(aviso: Aviso): Promise<boolean> {
    const respuesta: Respuesta = { tipo: 'texto', texto: aviso.texto };
    let enviado = false;
    switch (aviso.canal) {
      case 'chat_prueba': {
        const llave = this.llave(aviso.restauranteId, aviso.clienteId);
        const pendientes = this.bandejaChatPrueba.get(llave) ?? [];
        pendientes.push(respuesta);
        this.bandejaChatPrueba.set(llave, pendientes.slice(-20));
        enviado = true;
        break;
      }
      case 'whatsapp': {
        const restaurante = await this.prisma.restaurante.findUnique({
          where: { id: aviso.restauranteId },
          select: { whatsappPhoneNumberId: true },
        });
        if (!restaurante?.whatsappPhoneNumberId) {
          this.logger.error(`El restaurante ${aviso.restauranteId} no tiene número de WhatsApp configurado; no se pudo avisar.`);
          break;
        }
        enviado = await this.whatsapp.enviar(restaurante.whatsappPhoneNumberId, aviso.clienteId, [respuesta]);
        break;
      }
    }
    await this.conversaciones.agregarAlHistorial(aviso.conversacionId, { rol: 'mantha', texto: aviso.texto });
    return enviado;
  }

  /** Avisos pendientes del chat de prueba para una sesión (se vacían al leerlos). */
  pendientesChatPrueba(restauranteId: string, clienteId: string): Respuesta[] {
    const llave = this.llave(restauranteId, clienteId);
    const pendientes = this.bandejaChatPrueba.get(llave) ?? [];
    this.bandejaChatPrueba.delete(llave);
    return pendientes;
  }

  private llave(restauranteId: string, clienteId: string): string {
    return `${restauranteId}:${clienteId}`;
  }
}
