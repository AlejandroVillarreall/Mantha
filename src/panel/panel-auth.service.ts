import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Restaurante } from '@prisma/client';
import { verifyPassword } from '../common/password';
import { Env } from '../config/env';
import { PrismaService } from '../prisma/prisma.service';

/** Cuánto dura la sesión del panel (un turno largo de cocina). */
export const DURACION_SESION_MS = 16 * 60 * 60 * 1000;
const MAX_FALLOS = 5;
const BLOQUEO_MS = 5 * 60 * 1000;

interface ContenidoSesion {
  /** id del restaurante */
  r: string;
  /** huella de la contraseña: si se cambia la contraseña, las sesiones anteriores dejan de servir */
  v: string;
  /** expira (ms) */
  e: number;
}

/**
 * Acceso al panel de cocina: contraseña del restaurante (hash scrypt en la BD) y sesión firmada con HMAC
 * en una cookie HttpOnly. No se guarda nada en la BD por sesión.
 */
@Injectable()
export class PanelAuthService {
  private readonly logger = new Logger(PanelAuthService.name);
  private readonly secreto: Buffer;
  private readonly fallos = new Map<string, { cuenta: number; hasta: number }>();

  constructor(
    private readonly prisma: PrismaService,
    config: ConfigService<Env, true>,
  ) {
    const secreto = config.get('PANEL_SESION_SECRETO', { infer: true });
    if (!secreto) {
      this.logger.warn('PANEL_SESION_SECRETO no está configurado: las sesiones del panel se pierden al reiniciar la app.');
    }
    this.secreto = secreto ? Buffer.from(secreto) : randomBytes(32);
  }

  async restaurantePorSlug(slug: string): Promise<Restaurante> {
    const restaurante = await this.prisma.restaurante.findUnique({ where: { slug } });
    if (!restaurante?.activo) throw new NotFoundException(`No existe el restaurante "${slug}"`);
    return restaurante;
  }

  /** Minutos que faltan para poder volver a intentar (0 si no está bloqueado). */
  bloqueado(llave: string): number {
    const f = this.fallos.get(llave);
    if (!f || f.cuenta < MAX_FALLOS) return 0;
    const resta = f.hasta - Date.now();
    if (resta <= 0) {
      this.fallos.delete(llave);
      return 0;
    }
    return Math.ceil(resta / 60_000);
  }

  /** Revisa la contraseña. Si es correcta devuelve el token de sesión; si no, null. */
  async entrar(restaurante: Restaurante, password: string, llave: string): Promise<string | null> {
    const ok = await verifyPassword(password, restaurante.panelPasswordHash);
    if (!ok) {
      const f = this.fallos.get(llave) ?? { cuenta: 0, hasta: 0 };
      f.cuenta += 1;
      f.hasta = Date.now() + BLOQUEO_MS;
      this.fallos.set(llave, f);
      this.logger.warn(`Contraseña incorrecta en el panel de ${restaurante.slug} (${f.cuenta} intento(s))`);
      return null;
    }
    this.fallos.delete(llave);
    return this.firmar({ r: restaurante.id, v: this.huella(restaurante), e: Date.now() + DURACION_SESION_MS });
  }

  /** true si el token es válido para ese restaurante. */
  sesionValida(token: string | undefined, restaurante: Restaurante): boolean {
    if (!token) return false;
    const [cuerpo, firma] = token.split('.');
    if (!cuerpo || !firma) return false;
    const esperada = this.hmac(cuerpo);
    const recibida = Buffer.from(firma, 'base64url');
    if (recibida.length !== esperada.length || !timingSafeEqual(recibida, esperada)) return false;
    try {
      const c = JSON.parse(Buffer.from(cuerpo, 'base64url').toString('utf8')) as ContenidoSesion;
      return c.r === restaurante.id && c.v === this.huella(restaurante) && c.e > Date.now();
    } catch {
      return false;
    }
  }

  private firmar(contenido: ContenidoSesion): string {
    const cuerpo = Buffer.from(JSON.stringify(contenido)).toString('base64url');
    return `${cuerpo}.${this.hmac(cuerpo).toString('base64url')}`;
  }

  private hmac(texto: string): Buffer {
    return createHmac('sha256', this.secreto).update(texto).digest();
  }

  private huella(restaurante: Restaurante): string {
    return this.hmac(`pw:${restaurante.panelPasswordHash}`).toString('base64url').slice(0, 16);
  }
}
