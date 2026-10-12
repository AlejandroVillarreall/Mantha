import { z } from 'zod';

/** Mensaje que llega de cualquier canal (chat de prueba o WhatsApp). */
export const mensajeEntranteSchema = z.discriminatedUnion('tipo', [
  z.object({ tipo: z.literal('texto'), texto: z.string().trim().min(1).max(2000) }),
  z.object({
    tipo: z.literal('ubicacion'),
    latitud: z.number().min(-90).max(90),
    longitud: z.number().min(-180).max(180),
    nombre: z.string().max(200).optional(),
    direccion: z.string().max(500).optional(),
  }),
]);
export type MensajeEntrante = z.infer<typeof mensajeEntranteSchema>;

/** Lo que el sistema le contesta al cliente. Cada canal decide cómo mostrarlo. */
export interface Respuesta {
  tipo: 'texto';
  texto: string;
}
