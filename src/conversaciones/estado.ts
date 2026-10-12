import { z } from 'zod';

/**
 * Forma de los campos JSON de Conversacion (carrito, datosCliente, historial).
 * Se validan al leerlos: si algo viene corrupto, se descarta en lugar de tumbar la conversación.
 */

const centavos = z.number().int().nonnegative();

export const itemCarritoSchema = z.object({
  id: z.string(), // corto y estable, para quitar o cambiar un renglón concreto
  productoId: z.string(),
  nombre: z.string(),
  cantidad: z.number().int().positive(),
  precioUnitario: centavos,
  opciones: z.array(z.object({ grupo: z.string(), opcion: z.string() })).default([]),
  extras: z.array(z.object({ nombre: z.string(), precio: centavos })).default([]),
  notas: z.string().optional(),
});
export type ItemCarrito = z.infer<typeof itemCarritoSchema>;

export const datosClienteSchema = z.object({
  nombre: z.string().optional(),
  telefono: z.string().optional(),
  tipoEntrega: z.enum(['domicilio', 'recoger']).optional(),
  ubicacion: z.object({ latitud: z.number(), longitud: z.number() }).optional(),
  direccion: z.string().optional(),
  referencias: z.string().optional(),
  formaPago: z.enum(['efectivo', 'transferencia']).optional(),
  pagaCon: centavos.optional(),
  /** Firma del último resumen mostrado. Si el carrito o los datos cambian, ya no coincide y hay que volver a mostrarlo. */
  firmaResumen: z.string().optional(),
});
export type DatosCliente = z.infer<typeof datosClienteSchema>;

export const entradaHistorialSchema = z.object({
  rol: z.enum(['cliente', 'mantha']),
  texto: z.string(),
});
export type EntradaHistorial = z.infer<typeof entradaHistorialSchema>;

export function leerCarrito(valor: unknown): ItemCarrito[] {
  const r = z.array(itemCarritoSchema).safeParse(valor);
  return r.success ? r.data : [];
}

export function leerDatosCliente(valor: unknown): DatosCliente {
  const r = datosClienteSchema.safeParse(valor);
  return r.success ? r.data : {};
}

export function leerHistorial(valor: unknown): EntradaHistorial[] {
  const r = z.array(entradaHistorialSchema).safeParse(valor);
  return r.success ? r.data : [];
}
