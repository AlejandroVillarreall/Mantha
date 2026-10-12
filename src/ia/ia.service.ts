import Anthropic from '@anthropic-ai/sdk';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { formatearDinero } from '../common/dinero';
import { horaLocal } from '../common/horario';
import { Env } from '../config/env';
import { EntradaHistorial } from '../conversaciones/estado';
import { ContextoTurno } from './contexto';
import { DEFINICIONES_HERRAMIENTAS, HerramientasService } from './herramientas.service';
import { promptEstatico } from './prompt';

/** Máximo de idas y vueltas con herramientas en un solo mensaje del cliente (evita ciclos infinitos). */
const MAX_PASOS = 8;

export class SinApiKeyError extends Error {
  constructor() {
    super('Falta ANTHROPIC_API_KEY en .env');
  }
}

@Injectable()
export class IaService {
  private readonly logger = new Logger(IaService.name);
  private readonly cliente: Anthropic | null;
  private readonly modelo: string;
  private readonly effort: Env['ANTHROPIC_EFFORT'];

  constructor(
    config: ConfigService<Env, true>,
    private readonly herramientas: HerramientasService,
  ) {
    const apiKey = config.get('ANTHROPIC_API_KEY', { infer: true });
    this.cliente = apiKey ? new Anthropic({ apiKey }) : null;
    this.modelo = config.get('ANTHROPIC_MODEL', { infer: true });
    this.effort = config.get('ANTHROPIC_EFFORT', { infer: true });
    if (!this.cliente) this.logger.warn('ANTHROPIC_API_KEY no está configurada: el bot no podrá responder.');
  }

  /**
   * Un turno: Claude lee el historial y el mensaje nuevo, llama herramientas (que modifican ctx)
   * y escribe su respuesta. Todo lo que hay que enviarle al cliente queda en ctx.salida, en orden.
   */
  async responder(ctx: ContextoTurno, historial: EntradaHistorial[], mensajeCliente: string): Promise<void> {
    if (!this.cliente) throw new SinApiKeyError();

    const system: Anthropic.TextBlockParam[] = [
      {
        type: 'text',
        text: promptEstatico(ctx.restaurante, ctx.sucursal, ctx.catalogo),
        cache_control: { type: 'ephemeral' },
      },
      { type: 'text', text: this.promptEstado(ctx, historial.length === 0) },
    ];
    const messages: Anthropic.MessageParam[] = [
      ...historial.map(
        (h): Anthropic.MessageParam => ({ role: h.rol === 'cliente' ? 'user' : 'assistant', content: h.texto }),
      ),
      { role: 'user', content: mensajeCliente },
    ];

    for (let paso = 1; paso <= MAX_PASOS; paso++) {
      const respuesta = await this.cliente.messages.create({
        model: this.modelo,
        max_tokens: 8000,
        output_config: { effort: this.effort },
        system,
        tools: DEFINICIONES_HERRAMIENTAS,
        messages,
      });
      const u = respuesta.usage;
      this.logger.debug(
        `paso ${paso}: ${respuesta.stop_reason} · entrada ${u.input_tokens} (+${u.cache_read_input_tokens ?? 0} de caché) · salida ${u.output_tokens}`,
      );

      if (respuesta.stop_reason === 'refusal') {
        this.decir(ctx, `Perdón, con eso no te puedo ayudar 🙏 ¿Te ayudo con tu pedido de ${ctx.restaurante.nombre}?`);
        return;
      }

      // Texto que Claude escribe antes de llamar herramientas (p. ej. "¡Claro! Aquí está el menú:")
      for (const bloque of respuesta.content) {
        if (bloque.type === 'text' && bloque.text.trim()) this.decir(ctx, bloque.text.trim());
      }

      const llamadas = respuesta.content.filter((b): b is Anthropic.ToolUseBlock => b.type === 'tool_use');
      if (respuesta.stop_reason !== 'tool_use' || llamadas.length === 0) return;

      // Se devuelve el contenido completo (incluidos los bloques de razonamiento) tal cual llegó.
      messages.push({ role: 'assistant', content: respuesta.content });
      const resultados: Anthropic.ToolResultBlockParam[] = [];
      // El turno termina si algo ya le pidió respuesta al cliente (menú, botones, resumen) y nada falló.
      let algoEsperaRespuesta = false;
      let huboError = false;
      for (const llamada of llamadas) {
        let resultado: Record<string, unknown>;
        try {
          resultado = await this.herramientas.ejecutar(ctx, llamada.name, llamada.input);
        } catch (error) {
          this.logger.error(`Falló la herramienta ${llamada.name}`, error instanceof Error ? error.stack : error);
          resultado = { ok: false, error: 'Error interno del sistema. Discúlpate y pide que lo intente de nuevo.' };
        }
        if (resultado.fin_del_turno === true) algoEsperaRespuesta = true;
        else if (resultado.ok === false) huboError = true;
        this.logger.debug(`🔧 ${llamada.name} ${JSON.stringify(llamada.input)} → ${JSON.stringify(resultado).slice(0, 300)}`);
        resultados.push({
          type: 'tool_result',
          tool_use_id: llamada.id,
          content: JSON.stringify(resultado),
          is_error: resultado.ok === false ? true : undefined,
        });
      }
      // Ya se le mandó al cliente algo que espera su respuesta: no hace falta que Claude escriba más.
      if (algoEsperaRespuesta && !huboError) return;
      messages.push({ role: 'user', content: resultados });
    }
    this.logger.warn(`Se alcanzó el máximo de ${MAX_PASOS} pasos con herramientas (conv ${ctx.conversacionId})`);
  }

  private decir(ctx: ContextoTurno, texto: string): void {
    ctx.salida.push({ respuesta: { tipo: 'texto', texto }, paraHistorial: texto });
  }

  /** Lo que cambia en cada mensaje: hora, datos del cliente, carrito y lo que falta. */
  private promptEstado(ctx: ContextoTurno, primerMensaje: boolean): string {
    const d = ctx.datos;
    const resumen = this.herramientas.resumen(ctx);
    const datos = [
      `nombre: ${d.nombre ?? '(falta)'}`,
      `entrega: ${d.tipoEntrega ?? '(falta)'}`,
      ...(d.tipoEntrega === 'domicilio'
        ? [
            `ubicación (pin): ${d.ubicacion ? 'recibida' : 'no'}`,
            `dirección escrita: ${d.direccion ?? 'no'}`,
            `referencias: ${d.referencias ?? 'no'}`,
          ]
        : []),
      `pago: ${d.formaPago ?? '(falta)'}${d.pagaCon !== undefined ? `, paga con ${formatearDinero(d.pagaCon)}` : ''}`,
    ];
    const carrito = ctx.carrito.length
      ? ctx.carrito.map((i) => JSON.stringify(this.herramientas.describirRenglon(i))).join('\n') +
        `\nSubtotal: ${formatearDinero(resumen.subtotal)}`
      : '(vacío)';

    return `## Estado actual (lo actualiza el sistema en cada mensaje)
Hora local: ${horaLocal(ctx.restaurante.zonaHoraria)}. ${primerMensaje ? 'Es el primer mensaje de la conversación: saluda y preséntate.' : 'La conversación ya empezó: no vuelvas a presentarte.'}
Datos del cliente: ${datos.join(' · ')}
Carrito:
${carrito}
Falta para confirmar: ${resumen.faltantes.length ? resumen.faltantes.join('; ') : 'nada, ya se puede mostrar el resumen y confirmar'}`;
  }
}
