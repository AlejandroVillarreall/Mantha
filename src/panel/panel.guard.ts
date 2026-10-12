import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Restaurante } from '@prisma/client';
import type { Request } from 'express';
import { PanelAuthService } from './panel-auth.service';

export type RequestPanel = Request & { restaurante?: Restaurante };

export function nombreCookie(slug: string): string {
  return `mantha_panel_${slug.replace(/[^a-z0-9-]/gi, '')}`;
}

export function leerCookie(req: Request, nombre: string): string | undefined {
  for (const parte of (req.headers.cookie ?? '').split(';')) {
    const [clave, ...valor] = parte.trim().split('=');
    if (clave === nombre) return decodeURIComponent(valor.join('='));
  }
  return undefined;
}

/** Protege la API del panel: exige la cookie de sesión del restaurante del slug. */
@Injectable()
export class PanelGuard implements CanActivate {
  constructor(private readonly auth: PanelAuthService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest<RequestPanel>();
    const slug = String(req.params.slug ?? '');
    const restaurante = await this.auth.restaurantePorSlug(slug);
    if (!this.auth.sesionValida(leerCookie(req, nombreCookie(slug)), restaurante)) {
      throw new UnauthorizedException('Inicia sesión en el panel');
    }
    req.restaurante = restaurante;
    return true;
  }
}
