import { Injectable, Logger } from '@nestjs/common';
import { Canal } from '@prisma/client';
import { ConfigService } from '@nestjs/config';
import { dentroDeHorario, horaLocal } from '../common/horario';
import { Env } from '../config/env';
import { ConversacionesService } from '../conversaciones/conversaciones.service';
import { DatosCliente, leerCarrito, leerDatosCliente, leerHistorial } from '../conversaciones/estado';
import { ContextoTurno } from '../ia/contexto';
import { IaService, SinApiKeyError } from '../ia/ia.service';
import { MenuService } from '../menu/menu.service';
import { PrismaService } from '../prisma/prisma.service';
import { RestaurantesService } from '../restaurantes/restaurantes.service';
import { MensajeEntrante, Respuesta } from './tipos';

/** Tras este tiempo sin mensajes, la siguiente plática empieza con carrito nuevo (se recuerda el nombre). */
const EXPIRA_CONVERSACION_MS = 6 * 60 * 60 * 1000;
/** Si nadie del equipo atendió en este tiempo, Mantha vuelve a responder. */
const EXPIRA_ESPERA_PERSONA_MS = 60 * 60 * 1000;

/**
 * Núcleo de Mantha, independiente del canal: el chat de prueba y WhatsApp llaman a procesarMensaje
 * exactamente igual y solo cambian cómo muestran las respuestas.
 */
@Injectable()
export class NucleoService {
  private readonly logger = new Logger(NucleoService.name);
  /** Cola por cliente: si manda dos mensajes seguidos, se procesan en orden y sin pisarse. */
  private readonly colas = new Map<string, Promise<unknown>>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService<Env, true>,
    private readonly restaurantes: RestaurantesService,
    private readonly menu: MenuService,
    private readonly conversaciones: ConversacionesService,
    private readonly ia: IaService,
  ) {}

  procesarMensaje(restauranteId: string, clienteId: string, mensaje: MensajeEntrante, canal: Canal): Promise<Respuesta[]> {
    const llave = `${restauranteId}:${canal}:${clienteId}`;
    const anterior = this.colas.get(llave) ?? Promise.resolve();
    const actual = anterior.catch(() => undefined).then(() => this.procesar(restauranteId, clienteId, mensaje, canal));
    this.colas.set(llave, actual);
    void actual.finally(() => {
      if (this.colas.get(llave) === actual) this.colas.delete(llave);
    });
    return actual;
  }

  private async procesar(restauranteId: string, clienteId: string, mensaje: MensajeEntrante, canal: Canal): Promise<Respuesta[]> {
    const restaurante = await this.prisma.restaurante.findUnique({ where: { id: restauranteId } });
    if (!restaurante?.activo) return [];

    // Mientras haya una sola sucursal activa, todos los pedidos van a ella y no se pregunta.
    const [sucursal] = await this.restaurantes.sucursalesActivas(restauranteId);
    if (!sucursal) return [texto(`Por ahora ${restaurante.nombre} no está tomando pedidos por este medio. ¡Gracias! 🙏`)];

    const conversacion = await this.conversaciones.obtenerOCrear(restauranteId, canal, clienteId);
    let carrito = leerCarrito(conversacion.carrito);
    let datos = leerDatosCliente(conversacion.datosCliente);
    let historial = leerHistorial(conversacion.historial);
    let estado = conversacion.estado;
    const inactivo = Date.now() - conversacion.ultimoMensajeAt.getTime();

    if (inactivo > EXPIRA_CONVERSACION_MS) {
      carrito = [];
      historial = [];
      datos = { nombre: datos.nombre, telefono: datos.telefono };
      estado = 'activa';
    }
    if (estado === 'esperando_persona') {
      if (inactivo < EXPIRA_ESPERA_PERSONA_MS) {
        // Lo está atendiendo una persona: Mantha no contesta.
        await this.conversaciones.guardar(conversacion.id, { estado, carrito, datos, historial });
        return [];
      }
      estado = 'activa';
    }

    const abierto =
      this.config.get('MANTHA_IGNORAR_HORARIO', { infer: true }) ||
      dentroDeHorario(horaLocal(restaurante.zonaHoraria), sucursal.horaApertura, sucursal.horaCierre);
    if (!abierto) {
      return [
        texto(
          `¡Hola! Soy Mantha, de ${restaurante.nombre} 🍣\nEn este momento estamos cerrados. ` +
            `Nuestro horario en ${sucursal.nombre} es de ${sucursal.horarioTexto} (${sucursal.dias.toLowerCase()}). ¡Te esperamos!`,
        ),
      ];
    }

    if (canal === 'whatsapp') datos.telefono = clienteId;
    const textoCliente = this.textoParaClaude(mensaje, datos);

    const ctx: ContextoTurno = {
      restaurante,
      sucursal,
      catalogo: await this.menu.catalogo(restauranteId),
      conversacionId: conversacion.id,
      canal,
      estado,
      carrito,
      datos,
      abierto,
      salida: [],
    };

    try {
      await this.ia.responder(ctx, historial, textoCliente);
    } catch (error) {
      if (error instanceof SinApiKeyError) this.logger.error(error.message);
      else this.logger.error('Error al procesar el mensaje con Claude', error instanceof Error ? error.stack : error);
      // Lo que alcanzaron a hacer las herramientas (p. ej. un pedido ya creado) sí se guarda abajo.
      ctx.salida.push({ respuesta: texto('Uy, tuvimos un problema técnico 😅 ¿Me lo repites en un momento?'), paraHistorial: '' });
    }

    if (ctx.salida.length === 0 && ctx.estado === 'activa') {
      ctx.salida.push({ respuesta: texto('Perdón, no te entendí bien 😅 ¿Me lo repites?'), paraHistorial: '' });
    }

    // Si Mantha no alcanzó a decir nada (falla técnica), el mensaje no entra al historial: el cliente lo reenvía.
    const respuestaMantha = ctx.salida.map((s) => s.paraHistorial).filter(Boolean).join('\n');
    if (respuestaMantha) historial.push({ rol: 'cliente', texto: textoCliente }, { rol: 'mantha', texto: respuestaMantha });

    await this.conversaciones.guardar(conversacion.id, {
      estado: ctx.estado,
      carrito: ctx.carrito,
      datos: ctx.datos,
      historial,
    });
    return ctx.salida.map((s) => s.respuesta);
  }

  /** Convierte el mensaje a texto para Claude. La ubicación la guarda el código directamente. */
  private textoParaClaude(mensaje: MensajeEntrante, datos: DatosCliente): string {
    if (mensaje.tipo === 'texto') return mensaje.texto;
    datos.ubicacion = { latitud: mensaje.latitud, longitud: mensaje.longitud };
    datos.tipoEntrega = 'domicilio';
    const lugar = [mensaje.nombre, mensaje.direccion].filter(Boolean).join(', ');
    return `[El cliente compartió su ubicación de WhatsApp 📍${lugar ? ` (${lugar})` : ''}. Ya quedó guardada para la entrega a domicilio.]`;
  }

  async reiniciar(restauranteId: string, clienteId: string, canal: Canal): Promise<void> {
    await this.conversaciones.reiniciar(restauranteId, canal, clienteId);
  }
}

function texto(t: string): Respuesta {
  return { tipo: 'texto', texto: t };
}
