import { Canal, EstadoConversacion, Restaurante, Sucursal } from '@prisma/client';
import { DatosCliente, ItemCarrito } from '../conversaciones/estado';
import { Catalogo } from '../menu/catalogo';
import { Respuesta } from '../nucleo/tipos';

/**
 * Estado de un turno de conversación. Las herramientas lo modifican en memoria
 * y el núcleo lo guarda en la base de datos al terminar el turno.
 */
export interface ContextoTurno {
  restaurante: Restaurante;
  sucursal: Sucursal;
  catalogo: Catalogo;
  conversacionId: string;
  canal: Canal;
  estado: EstadoConversacion;
  carrito: ItemCarrito[];
  datos: DatosCliente;
  /** Si la sucursal está abierta en este momento (o se ignora el horario en pruebas). */
  abierto: boolean;
  /** Mensajes en orden: texto de Claude y mensajes armados por el código (menú, resumen, confirmación). */
  salida: { respuesta: Respuesta; paraHistorial: string }[];
  /** Ya se envió una pregunta con botones o lista en este turno (solo una a la vez, para no revolver al cliente). */
  preguntaEnviada?: boolean;
}
