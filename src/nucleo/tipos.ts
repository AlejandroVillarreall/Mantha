import { z } from 'zod';

/** Archivos que Mantha acepta (comprobantes de pago). */
export const MIMES_ARCHIVO = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'] as const;
export const MAX_BYTES_ARCHIVO = 5 * 1024 * 1024;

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
  /** El cliente tocó un botón o un renglón de una lista (en WhatsApp: mensaje "interactive"). */
  z.object({ tipo: z.literal('seleccion'), id: z.string().trim().min(1).max(256), titulo: z.string().trim().max(100) }),
  /** Foto o PDF (p. ej. el comprobante de una transferencia), en base64. */
  z.object({
    tipo: z.literal('archivo'),
    mime: z.enum(MIMES_ARCHIVO),
    datos: z
      .string()
      .max(Math.ceil(MAX_BYTES_ARCHIVO / 3) * 4)
      .regex(/^[A-Za-z0-9+/]+={0,2}$/, 'datos en base64'),
    nombre: z.string().trim().max(200).optional(),
  }),
]);
export type MensajeEntrante = z.infer<typeof mensajeEntranteSchema>;

/**
 * Lo que el sistema le contesta al cliente. Cada canal decide cómo mostrarlo.
 * Los límites son los de los mensajes interactivos de WhatsApp, para que la fase 4 los mande tal cual.
 */
export type Respuesta = RespuestaTexto | RespuestaBotones | RespuestaLista | RespuestaDocumento | RespuestaPedirUbicacion;

export interface RespuestaTexto {
  tipo: 'texto';
  texto: string;
  /** Mostrar la vista previa del link que trae el texto (en WhatsApp: preview_url). */
  vistaPrevia?: boolean;
}

/** Hasta 3 botones de respuesta rápida (título de máximo 20 caracteres). */
export interface RespuestaBotones {
  tipo: 'botones';
  texto: string;
  botones: { id: string; titulo: string }[];
}

/** Lista desplegable: un botón (máx. 20 caracteres) que abre hasta 10 renglones (título máx. 24, descripción máx. 72). */
export interface RespuestaLista {
  tipo: 'lista';
  texto: string;
  boton: string;
  secciones: { titulo: string; filas: { id: string; titulo: string; descripcion?: string }[] }[];
}

/**
 * Archivo (p. ej. el menú en PDF). "url" es una ruta de esta misma app ("/api/…"): cada canal le antepone
 * su dominio público (WhatsApp descarga el archivo desde ahí). "texto" es el pie del documento.
 */
export interface RespuestaDocumento {
  tipo: 'documento';
  url: string;
  nombreArchivo: string;
  texto: string;
}

/** Pide al cliente que comparta su ubicación (en WhatsApp: botón "Enviar ubicación", location_request_message). */
export interface RespuestaPedirUbicacion {
  tipo: 'pedir_ubicacion';
  texto: string;
}

export const LIMITES = {
  textoInteractivo: 1024,
  botones: 3,
  tituloBoton: 20,
  filasLista: 10,
  tituloFila: 24,
  descripcionFila: 72,
  tituloSeccion: 24,
} as const;

/** Recorta un texto a un largo máximo con "…". */
export function recortar(texto: string, max: number): string {
  return texto.length <= max ? texto : `${texto.slice(0, max - 1).trimEnd()}…`;
}
