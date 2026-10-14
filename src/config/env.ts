import { z } from 'zod';

/**
 * Variables de entorno. Se validan al arrancar: si falta algo obligatorio, la app no inicia.
 * Las variables de fases posteriores son opcionales por ahora.
 */
const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  DATABASE_URL: z.string().url(),
  DIRECT_URL: z.string().url(),
  // Fase 2
  ANTHROPIC_API_KEY: z.string().optional(),
  ANTHROPIC_MODEL: z.string().default('claude-haiku-5-5'),
  // Cuánto razona el modelo antes de responder
  ANTHROPIC_EFFORT: z.enum(['low', 'medium', 'high']).default('medium'),
  // Chat web de prueba en /chat (en producción conviene apagarlo: crea pedidos reales y gasta tokens)
  CHAT_PRUEBA_HABILITADO: z
    .enum(['true', 'false'])
    .default('true')
    .transform((v) => v === 'true'),
  // Solo para pruebas: atender aunque la sucursal esté cerrada
  MANTHA_IGNORAR_HORARIO: z
    .enum(['true', 'false'])
    .default('false')
    .transform((v) => v === 'true'),
  // Fase 3: firma de las sesiones del panel de cocina. Si falta, se genera una al arrancar
  // (las sesiones se pierden al reiniciar). En producción conviene fijarla.
  PANEL_SESION_SECRETO: z.preprocess(
    (v) => (v === '' ? undefined : v),
    z.string().min(32, 'debe tener al menos 32 caracteres').optional(),
  ),
  // Fase 4
  WHATSAPP_ACCESS_TOKEN: z.string().optional(),
  WHATSAPP_VERIFY_TOKEN: z.string().optional(),
  WHATSAPP_APP_SECRET: z.string().optional(),
  WHATSAPP_API_VERSION: z.string().default('v23.0'),
  // Dirección pública de la app (p. ej. https://mantha.onrender.com o la del túnel). WhatsApp descarga
  // de ahí los documentos (menú en PDF). Sin "/" al final.
  URL_PUBLICA: z.preprocess(
    (v) => (v === '' ? undefined : typeof v === 'string' ? v.replace(/\/+$/, '') : v),
    z.string().url().optional(),
  ),
});

export type Env = z.infer<typeof envSchema>;

export function validarEnv(config: Record<string, unknown>): Env {
  // En Render, si no se puso URL_PUBLICA, se usa la dirección que Render le da al servicio (https://<nombre>.onrender.com).
  const urlRender = config.RENDER_EXTERNAL_URL;
  if (!config.URL_PUBLICA && typeof urlRender === 'string' && urlRender) config = { ...config, URL_PUBLICA: urlRender };
  const resultado = envSchema.safeParse(config);
  if (!resultado.success) {
    const errores = resultado.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`Variables de entorno inválidas:\n${errores.join('\n')}`);
  }
  return resultado.data;
}
