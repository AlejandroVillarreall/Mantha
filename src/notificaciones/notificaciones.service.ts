import { Injectable, Logger } from '@nestjs/common';
import { Canal } from '@prisma/client';
import { ConversacionesService } from '../conversaciones/conversaciones.service';
import { Respuesta } from '../nucleo/tipos';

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
 * - WhatsApp: se enviarán con la Cloud API en la fase 4.
 * El aviso también entra al historial de la conversación, para que Claude sepa qué se le dijo al cliente.
 */
@Injectable()
export class NotificacionesService {
  private readonly logger = new Logger(NotificacionesService.name);
  private readonly bandejaChatPrueba = new Map<string, Respuesta[]>();

  constructor(private readonly conversaciones: ConversacionesService) {}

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
      case 'whatsapp':
        // Fase 4: enviar por la Cloud API.
        this.logger.warn(`Aviso por WhatsApp pendiente (fase 4) para ${aviso.clienteId}: ${aviso.texto}`);
        break;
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
