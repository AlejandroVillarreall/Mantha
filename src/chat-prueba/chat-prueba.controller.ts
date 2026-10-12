import { BadRequestException, Body, Controller, HttpCode, NotFoundException, Param, Post } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import { Env } from '../config/env';
import { NucleoService } from '../nucleo/nucleo.service';
import { mensajeEntranteSchema, Respuesta } from '../nucleo/tipos';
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

  private async restaurante(slug: string) {
    if (!this.config.get('CHAT_PRUEBA_HABILITADO', { infer: true })) throw new NotFoundException();
    return this.restaurantes.obtenerPorSlug(slug);
  }
}
