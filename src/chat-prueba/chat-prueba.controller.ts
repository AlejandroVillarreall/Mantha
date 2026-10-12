import { BadRequestException, Body, Controller, Get, HttpCode, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { Env } from '../config/env';
import { NotificacionesService } from '../notificaciones/notificaciones.service';
import { NucleoService } from '../nucleo/nucleo.service';
import { mensajeEntranteSchema, Respuesta } from '../nucleo/tipos';
import { PedidosService } from '../pedidos/pedidos.service';
import { RestaurantesService } from '../restaurantes/restaurantes.service';

const sesionId = z.string().regex(/^[a-zA-Z0-9_-]{8,64}$/, 'sesionId inválido');
const mensajeBody = z.object({ sesionId, mensaje: mensajeEntranteSchema });
const reiniciarBody = z.object({ sesionId });

function validar<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  return r.data;
}

/**
 * API del chat web de prueba (/chat). Usa el mismo núcleo que WhatsApp;
 * el cliente se identifica con un id de sesión generado por el navegador.
 */
@Controller('api/chat-prueba/:slug')
export class ChatPruebaController {
  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly restaurantes: RestaurantesService,
    private readonly nucleo: NucleoService,
    private readonly pedidos: PedidosService,
    private readonly notificaciones: NotificacionesService,
  ) {}

  @Post('mensaje')
  @HttpCode(200)
  async mensaje(@Param('slug') slug: string, @Body() body: unknown): Promise<{ respuestas: Respuesta[] }> {
    const { sesionId, mensaje } = validar(mensajeBody, body);
    const restaurante = await this.restaurante(slug);
    const respuestas = await this.nucleo.procesarMensaje(restaurante.id, sesionId, mensaje, 'chat_prueba');
    return { respuestas };
  }

  @Post('reiniciar')
  @HttpCode(200)
  async reiniciar(@Param('slug') slug: string, @Body() body: unknown): Promise<{ ok: true }> {
    const { sesionId } = validar(reiniciarBody, body);
    const restaurante = await this.restaurante(slug);
    await this.nucleo.reiniciar(restaurante.id, sesionId, 'chat_prueba');
    return { ok: true };
  }

  /** Comandas de los pedidos confirmados en esta sesión: lo que verá la cocina en el panel (fase 3). */
  @Get('comandas')
  async comandas(@Param('slug') slug: string, @Query('sesionId') id: unknown) {
    const sesion = validar(sesionId, id);
    const restaurante = await this.restaurante(slug);
    return { comandas: await this.pedidos.comandasDeConversacion(restaurante.id, 'chat_prueba', sesion) };
  }

  /** Avisos que mandó el restaurante desde el panel (cambio de estado, envío…). La página los consulta cada pocos segundos. */
  @Get('pendientes')
  async pendientes(@Param('slug') slug: string, @Query('sesionId') id: unknown): Promise<{ respuestas: Respuesta[] }> {
    const sesion = validar(sesionId, id);
    const restaurante = await this.restaurante(slug);
    return { respuestas: this.notificaciones.pendientesChatPrueba(restaurante.id, sesion) };
  }

  private async restaurante(slug: string) {
    if (!this.config.get('CHAT_PRUEBA_HABILITADO', { infer: true })) throw new NotFoundException();
    return this.restaurantes.obtenerPorSlug(slug);
  }
}
