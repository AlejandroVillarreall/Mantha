import { Injectable } from '@nestjs/common';
import { Canal, Conversacion, EstadoConversacion } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { DatosCliente, EntradaHistorial, ItemCarrito, leerHistorial } from './estado';

/** Cuántos mensajes recientes se guardan para darle contexto a Claude. */
export const MAX_HISTORIAL = 20;

@Injectable()
export class ConversacionesService {
  constructor(private readonly prisma: PrismaService) {}

  obtenerOCrear(restauranteId: string, canal: Canal, clienteId: string): Promise<Conversacion> {
    return this.prisma.conversacion.upsert({
      where: { restauranteId_canal_clienteId: { restauranteId, canal, clienteId } },
      update: {},
      create: { restauranteId, canal, clienteId },
    });
  }

  guardar(
    id: string,
    cambios: { estado: EstadoConversacion; carrito: ItemCarrito[]; datos: DatosCliente; historial: EntradaHistorial[] },
  ): Promise<Conversacion> {
    return this.prisma.conversacion.update({
      where: { id },
      data: {
        estado: cambios.estado,
        carrito: cambios.carrito,
        datosCliente: cambios.datos,
        historial: recortarHistorial(cambios.historial),
        ultimoMensajeAt: new Date(),
      },
    });
  }

  /** Agrega un mensaje al historial sin tocar lo demás (p. ej. un aviso que mandó el restaurante desde el panel). */
  async agregarAlHistorial(id: string, entrada: EntradaHistorial): Promise<void> {
    const conversacion = await this.prisma.conversacion.findUnique({ where: { id }, select: { historial: true } });
    if (!conversacion) return;
    const historial = [...leerHistorial(conversacion.historial), entrada];
    await this.prisma.conversacion.update({ where: { id }, data: { historial: recortarHistorial(historial) } });
  }

  /** Empieza de cero (botón "reiniciar" del chat de prueba). Los pedidos ya creados no se tocan. */
  async reiniciar(restauranteId: string, canal: Canal, clienteId: string): Promise<void> {
    await this.prisma.conversacion.updateMany({
      where: { restauranteId, canal, clienteId },
      data: { estado: 'activa', carrito: [], datosCliente: {}, historial: [] },
    });
  }
}

/** Deja los últimos mensajes, empezando siempre con uno del cliente (lo exige la API de Claude). */
export function recortarHistorial(historial: EntradaHistorial[]): EntradaHistorial[] {
  const recortado = historial.slice(-MAX_HISTORIAL);
  const inicio = recortado.findIndex((h) => h.rol === 'cliente');
  return inicio === -1 ? [] : recortado.slice(inicio);
}
