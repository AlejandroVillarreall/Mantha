import { createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { MensajeEntrante } from '../nucleo/tipos';

/** Valida la firma X-Hub-Signature-256 ("sha256=<hex>") que Meta calcula sobre el cuerpo crudo con el App Secret. */
export function firmaValida(cuerpoCrudo: Buffer, encabezado: string | undefined, appSecret: string): boolean {
  if (!encabezado?.startsWith('sha256=')) return false;
  const recibida = Buffer.from(encabezado.slice('sha256='.length), 'hex');
  const esperada = createHmac('sha256', appSecret).update(cuerpoCrudo).digest();
  return recibida.length === esperada.length && timingSafeEqual(recibida, esperada);
}

// Solo lo que usa Mantha; el resto del payload de Meta se ignora.
const mensajeSchema = z
  .object({
    from: z.string(),
    id: z.string(),
    type: z.string(),
    text: z.object({ body: z.string() }).optional(),
    location: z
      .object({
        latitude: z.number(),
        longitude: z.number(),
        name: z.string().optional(),
        address: z.string().optional(),
      })
      .optional(),
    interactive: z
      .object({
        type: z.string(),
        button_reply: z.object({ id: z.string(), title: z.string() }).optional(),
        list_reply: z.object({ id: z.string(), title: z.string() }).optional(),
      })
      .optional(),
    // Foto o archivo (p. ej. el comprobante de una transferencia): se descarga aparte con su id.
    image: z.object({ id: z.string(), mime_type: z.string().optional() }).optional(),
    document: z.object({ id: z.string(), mime_type: z.string().optional(), filename: z.string().optional() }).optional(),
    // Toque de un botón de plantilla (quick reply de un mensaje template)
    button: z.object({ payload: z.string().optional(), text: z.string() }).optional(),
  })
  .passthrough();

export const webhookSchema = z.object({
  object: z.string(),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: z.string(),
          value: z
            .object({
              metadata: z.object({ phone_number_id: z.string() }).optional(),
              messages: z.array(mensajeSchema).optional(),
              // Estados de los mensajes que mandó Mantha (enviado, entregado, leído o fallido).
              statuses: z
                .array(
                  z
                    .object({
                      id: z.string(),
                      status: z.string(),
                      recipient_id: z.string().optional(),
                      errors: z.array(z.object({ code: z.number(), title: z.string().optional(), message: z.string().optional(), error_data: z.object({ details: z.string() }).partial().optional() }).passthrough()).optional(),
                    })
                    .passthrough(),
                )
                .optional(),
            })
            .passthrough(),
        }),
      ),
    }),
  ),
});

export type MensajeWhatsapp = z.infer<typeof mensajeSchema>;

/** Tipos de mensaje que Mantha no puede ver ni escuchar: se le avisa a Claude para que pida que lo escriban. */
const NO_LEGIBLES: Record<string, string> = {
  image: 'una imagen',
  audio: 'un audio',
  video: 'un video',
  document: 'un archivo',
  sticker: 'un sticker',
  contacts: 'un contacto',
};

/**
 * Convierte un mensaje de WhatsApp al formato del núcleo. Devuelve null si no hay nada que contestar
 * (reacciones, avisos del sistema…).
 */
export function aMensajeEntrante(m: MensajeWhatsapp): MensajeEntrante | null {
  switch (m.type) {
    case 'text': {
      const texto = m.text?.body.trim().slice(0, 2000);
      return texto ? { tipo: 'texto', texto } : null;
    }
    case 'location':
      if (!m.location) return null;
      return {
        tipo: 'ubicacion',
        latitud: m.location.latitude,
        longitud: m.location.longitude,
        nombre: m.location.name?.slice(0, 200),
        direccion: m.location.address?.slice(0, 500),
      };
    case 'interactive': {
      const r = m.interactive?.button_reply ?? m.interactive?.list_reply;
      return r ? { tipo: 'seleccion', id: r.id.slice(0, 256), titulo: r.title.slice(0, 100) } : null;
    }
    case 'button':
      return m.button ? { tipo: 'texto', texto: m.button.text.slice(0, 2000) } : null;
    default: {
      const que = NO_LEGIBLES[m.type];
      return que
        ? { tipo: 'texto', texto: `[El cliente mandó ${que}; no puedes verlo ni escucharlo. Pídele amablemente que lo escriba.]` }
        : null;
    }
  }
}
