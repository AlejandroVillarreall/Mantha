import { Controller, ForbiddenException, Get, Header, HttpCode, Logger, Post, Query, Req, UnauthorizedException } from '@nestjs/common';
import type { RawBodyRequest } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Request } from 'express';
import { Env } from '../config/env';
import { firmaValida } from './webhook';
import { WhatsappService } from './whatsapp.service';

/** Webhook de la WhatsApp Cloud API. Un solo webhook para todos los restaurantes (se distinguen por phone_number_id). */
@Controller('webhook')
export class WhatsappController {
  private readonly logger = new Logger(WhatsappController.name);

  constructor(
    private readonly config: ConfigService<Env, true>,
    private readonly whatsapp: WhatsappService,
  ) {}

  /** Verificación que hace Meta al configurar el webhook: hay que devolver hub.challenge tal cual. */
  @Get()
  @Header('Content-Type', 'text/plain')
  verificar(
    @Query('hub.mode') modo: unknown,
    @Query('hub.verify_token') token: unknown,
    @Query('hub.challenge') reto: unknown,
  ): string {
    const esperado = this.config.get('WHATSAPP_VERIFY_TOKEN', { infer: true });
    if (!esperado || modo !== 'subscribe' || token !== esperado || typeof reto !== 'string') {
      this.logger.warn('Intento de verificación del webhook rechazado (revisa WHATSAPP_VERIFY_TOKEN).');
      throw new ForbiddenException();
    }
    this.logger.log('Webhook de WhatsApp verificado ✅');
    return reto;
  }

  /** Mensajes entrantes. Se valida la firma, se contesta 200 de inmediato y se procesa en segundo plano. */
  @Post()
  @HttpCode(200)
  recibir(@Req() req: RawBodyRequest<Request>): { ok: true } {
    const secreto = this.config.get('WHATSAPP_APP_SECRET', { infer: true });
    if (!secreto) {
      this.logger.error('Falta WHATSAPP_APP_SECRET: no se aceptan mensajes del webhook.');
      throw new UnauthorizedException();
    }
    if (!req.rawBody || !firmaValida(req.rawBody, req.header('x-hub-signature-256'), secreto)) {
      this.logger.warn('Webhook con firma inválida; se rechaza.');
      throw new UnauthorizedException();
    }
    void this.whatsapp.procesarNotificacion(req.body);
    return { ok: true };
  }
}
