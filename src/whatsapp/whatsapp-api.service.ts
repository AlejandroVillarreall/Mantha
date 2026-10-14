import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Env } from '../config/env';
import { LIMITES, recortar, Respuesta } from '../nucleo/tipos';

/** Largo máximo del texto de un mensaje normal de WhatsApp. */
const MAX_TEXTO = 4096;
/** Largo máximo del pie (caption) de un documento. */
const MAX_PIE = 1024;

/**
 * Envío de mensajes por la WhatsApp Cloud API (Graph API). Convierte cada `Respuesta` del núcleo
 * a su mensaje de WhatsApp: texto, botones, lista, documento o solicitud de ubicación.
 */
@Injectable()
export class WhatsappApiService {
  private readonly logger = new Logger(WhatsappApiService.name);

  constructor(private readonly config: ConfigService<Env, true>) {}

  /** Manda las respuestas en orden (una tras otra, para que lleguen en ese orden). Devuelve true si salieron todas. */
  async enviar(phoneNumberId: string, para: string, respuestas: Respuesta[]): Promise<boolean> {
    let todas = true;
    for (const respuesta of respuestas) {
      const mensaje = this.mensaje(respuesta);
      if (!mensaje) {
        todas = false;
        continue;
      }
      todas = (await this.post(phoneNumberId, { messaging_product: 'whatsapp', recipient_type: 'individual', to: destinatario(para), ...mensaje })) && todas;
    }
    return todas;
  }

  /** Marca el mensaje como leído (palomitas azules) y muestra "escribiendo…" mientras Mantha piensa. */
  async marcarLeido(phoneNumberId: string, mensajeId: string): Promise<void> {
    await this.post(phoneNumberId, {
      messaging_product: 'whatsapp',
      status: 'read',
      message_id: mensajeId,
      typing_indicator: { type: 'text' },
    });
  }

  /**
   * Descarga una foto o archivo que mandó el cliente: primero se pide la URL del medio y luego el archivo
   * (ambos con el token). Devuelve null si falla o pasa del tamaño máximo.
   */
  async descargarMedio(mediaId: string, maxBytes: number): Promise<{ mime: string; datos: Buffer } | null> {
    const token = this.config.get('WHATSAPP_ACCESS_TOKEN', { infer: true });
    if (!token) return null;
    const version = this.config.get('WHATSAPP_API_VERSION', { infer: true });
    const auth = { Authorization: `Bearer ${token}` };
    try {
      const info = await fetch(`https://graph.facebook.com/${version}/${encodeURIComponent(mediaId)}`, {
        headers: auth,
        signal: AbortSignal.timeout(15_000),
      });
      if (!info.ok) throw new Error(`info ${info.status}: ${(await info.text().catch(() => '')).slice(0, 300)}`);
      const { url, mime_type, file_size } = (await info.json()) as { url?: string; mime_type?: string; file_size?: number };
      if (!url || !mime_type) throw new Error('respuesta sin url o mime_type');
      if (file_size !== undefined && file_size > maxBytes) {
        this.logger.warn(`Archivo de ${file_size} bytes; pasa del máximo, no se descarga.`);
        return null;
      }
      const archivo = await fetch(url, { headers: auth, signal: AbortSignal.timeout(30_000) });
      if (!archivo.ok) throw new Error(`descarga ${archivo.status}`);
      const datos = Buffer.from(await archivo.arrayBuffer());
      return datos.length > maxBytes ? null : { mime: mime_type.split(';')[0]!.trim(), datos };
    } catch (error) {
      this.logger.error(`No se pudo descargar el archivo ${mediaId} de WhatsApp: ${error instanceof Error ? error.message : String(error)}`);
      return null;
    }
  }

  private mensaje(r: Respuesta): Record<string, unknown> | null {
    switch (r.tipo) {
      case 'texto':
        return { type: 'text', text: { body: recortar(r.texto, MAX_TEXTO), preview_url: r.vistaPrevia ?? false } };
      case 'botones':
        return {
          type: 'interactive',
          interactive: {
            type: 'button',
            body: { text: recortar(r.texto, LIMITES.textoInteractivo) },
            action: {
              buttons: r.botones.slice(0, LIMITES.botones).map((b) => ({
                type: 'reply',
                reply: { id: b.id, title: recortar(b.titulo, LIMITES.tituloBoton) },
              })),
            },
          },
        };
      case 'lista': {
        // WhatsApp acepta máximo 10 renglones en total (sumando todas las secciones).
        let restantes: number = LIMITES.filasLista;
        const secciones = r.secciones
          .map((s) => {
            const filas = s.filas.slice(0, Math.max(restantes, 0));
            restantes -= filas.length;
            return {
              title: recortar(s.titulo, LIMITES.tituloSeccion),
              rows: filas.map((f) => ({
                id: f.id,
                title: recortar(f.titulo, LIMITES.tituloFila),
                ...(f.descripcion ? { description: recortar(f.descripcion, LIMITES.descripcionFila) } : {}),
              })),
            };
          })
          .filter((s) => s.rows.length > 0);
        return {
          type: 'interactive',
          interactive: {
            type: 'list',
            body: { text: recortar(r.texto, LIMITES.textoInteractivo) },
            action: { button: recortar(r.boton, LIMITES.tituloBoton), sections: secciones },
          },
        };
      }
      case 'documento': {
        const base = this.config.get('URL_PUBLICA', { infer: true });
        if (!base) {
          this.logger.error('Falta URL_PUBLICA: WhatsApp no puede descargar el documento. Se manda solo el texto.');
          return { type: 'text', text: { body: recortar(r.texto, MAX_TEXTO) } };
        }
        const link = /^https?:\/\//.test(r.url) ? r.url : `${base}${r.url.startsWith('/') ? '' : '/'}${r.url}`;
        return { type: 'document', document: { link, filename: r.nombreArchivo, caption: recortar(r.texto, MAX_PIE) } };
      }
      case 'pedir_ubicacion':
        return {
          type: 'interactive',
          interactive: {
            type: 'location_request_message',
            body: { text: recortar(r.texto, LIMITES.textoInteractivo) },
            action: { name: 'send_location' },
          },
        };
    }
  }

  private async post(phoneNumberId: string, cuerpo: Record<string, unknown>): Promise<boolean> {
    const token = this.config.get('WHATSAPP_ACCESS_TOKEN', { infer: true });
    if (!token) {
      this.logger.error('Falta WHATSAPP_ACCESS_TOKEN: no se puede enviar por WhatsApp.');
      return false;
    }
    const version = this.config.get('WHATSAPP_API_VERSION', { infer: true });
    const url = `https://graph.facebook.com/${version}/${encodeURIComponent(phoneNumberId)}/messages`;
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(cuerpo),
        signal: AbortSignal.timeout(15_000),
      });
      if (res.ok) return true;
      const detalle = await res.text().catch(() => '');
      this.logger.error(`WhatsApp respondió ${res.status} (${String(cuerpo.type ?? cuerpo.status)}): ${detalle.slice(0, 500)}`);
      return false;
    } catch (error) {
      this.logger.error(`No se pudo contactar a WhatsApp: ${error instanceof Error ? error.message : String(error)}`);
      return false;
    }
  }
}

/**
 * Número al que se envía. En México WhatsApp identifica a muchos celulares como "521" + 10 dígitos,
 * pero la API solo entrega (y la lista de números de prueba solo acepta) "52" + 10 dígitos.
 */
export function destinatario(waId: string): string {
  return /^521\d{10}$/.test(waId) ? `52${waId.slice(3)}` : waId;
}
