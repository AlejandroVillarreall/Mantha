import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpException,
  HttpStatus,
  Param,
  Patch,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { EstadoPedido } from '@prisma/client';
import type { Request, Response } from 'express';
import { z } from 'zod';
import { aCentavos } from '../common/dinero';
import { PagosService } from '../pagos/pagos.service';
import { DURACION_SESION_MS, PanelAuthService } from './panel-auth.service';
import { nombreCookie, PanelGuard, RequestPanel } from './panel.guard';
import { PanelService } from './panel.service';

const PAGINA = join(__dirname, '..', '..', 'public', 'panel', 'index.html');

const entrarBody = z.object({ password: z.string().min(1).max(200) });
const estadoBody = z.object({ estado: z.nativeEnum(EstadoPedido) });
const envioBody = z.object({ envio: z.number().min(0).max(5000) }); // en pesos

function validar<T>(schema: z.ZodType<T>, body: unknown): T {
  const r = schema.safeParse(body);
  if (!r.success) throw new BadRequestException(r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`));
  return r.data;
}

/** Página del panel de cocina: /panel/:slug (la sesión y los datos van por la API). */
@Controller('panel')
export class PanelPaginaController {
  @Get(':slug')
  @Header('Content-Type', 'text/html; charset=utf-8')
  @Header('Cache-Control', 'no-cache')
  pagina(): Promise<string> {
    return readFile(PAGINA, 'utf8');
  }
}

@Controller('api/panel/:slug')
export class PanelController {
  constructor(
    private readonly auth: PanelAuthService,
    private readonly panel: PanelService,
    private readonly pagos: PagosService,
  ) {}

  @Post('entrar')
  @HttpCode(200)
  async entrar(
    @Param('slug') slug: string,
    @Body() body: unknown,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ ok: true; restaurante: string }> {
    const { password } = validar(entrarBody, body);
    const restaurante = await this.auth.restaurantePorSlug(slug);
    const llave = `${slug}:${ipDe(req)}`;
    const minutos = this.auth.bloqueado(llave);
    if (minutos > 0) {
      throw new HttpException(`Demasiados intentos. Espera ${minutos} min.`, HttpStatus.TOO_MANY_REQUESTS);
    }
    const token = await this.auth.entrar(restaurante, password, llave);
    if (!token) throw new UnauthorizedException('Contraseña incorrecta');
    res.cookie(nombreCookie(slug), token, {
      httpOnly: true,
      sameSite: 'strict',
      secure: esHttps(req),
      path: `/api/panel/${slug}`,
      maxAge: DURACION_SESION_MS,
    });
    return { ok: true, restaurante: restaurante.nombre };
  }

  @Post('salir')
  @HttpCode(200)
  salir(@Param('slug') slug: string, @Req() req: Request, @Res({ passthrough: true }) res: Response): { ok: true } {
    res.clearCookie(nombreCookie(slug), { httpOnly: true, sameSite: 'strict', secure: esHttps(req), path: `/api/panel/${slug}` });
    return { ok: true };
  }

  @Get('pedidos')
  @UseGuards(PanelGuard)
  @Header('Cache-Control', 'no-store')
  async pedidos(@Req() req: RequestPanel) {
    const restaurante = req.restaurante!;
    return {
      restaurante: { nombre: restaurante.nombre, zonaHoraria: restaurante.zonaHoraria },
      costoEnvioDefault: aCentavos(restaurante.costoEnvioDefault),
      pedidos: await this.panel.listar(restaurante),
    };
  }

  @Patch('pedidos/:id/estado')
  @UseGuards(PanelGuard)
  estado(@Req() req: RequestPanel, @Param('id') id: string, @Body() body: unknown) {
    const { estado } = validar(estadoBody, body);
    return this.panel.cambiarEstado(req.restaurante!, id, estado);
  }

  @Patch('pedidos/:id/envio')
  @UseGuards(PanelGuard)
  envio(@Req() req: RequestPanel, @Param('id') id: string, @Body() body: unknown) {
    const { envio } = validar(envioBody, body);
    return this.panel.cambiarEnvio(req.restaurante!, id, aCentavos(envio));
  }

  @Post('pedidos/:id/flotilla')
  @HttpCode(200)
  @UseGuards(PanelGuard)
  flotilla(@Req() req: RequestPanel, @Param('id') id: string) {
    return this.panel.marcarEnviadoAFlotilla(req.restaurante!, id);
  }

  /** Foto o PDF del comprobante de transferencia (se abre en otra pestaña). */
  @Get('pedidos/:id/comprobantes/:comprobanteId')
  @UseGuards(PanelGuard)
  async comprobante(
    @Req() req: RequestPanel,
    @Param('id') id: string,
    @Param('comprobanteId') comprobanteId: string,
    @Res() res: Response,
  ): Promise<void> {
    const c = await this.pagos.archivo(req.restaurante!.id, id, comprobanteId);
    res.set({
      'Content-Type': c.mime,
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Disposition': `inline; filename="${encodeURIComponent(c.nombreArchivo ?? `comprobante-${comprobanteId}`)}"`,
    });
    res.send(Buffer.from(c.datos));
  }
}

function ipDe(req: Request): string {
  const reenviada = req.headers['x-forwarded-for'];
  const primera = (Array.isArray(reenviada) ? reenviada[0] : reenviada)?.split(',')[0]?.trim();
  return primera || req.socket.remoteAddress || 'desconocida';
}

/** Detrás del proxy de Render la petición llega por HTTP, pero el cliente usó HTTPS. */
function esHttps(req: Request): boolean {
  return req.secure || req.headers['x-forwarded-proto'] === 'https';
}
