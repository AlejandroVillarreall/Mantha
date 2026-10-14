/**
 * Seed de Mantha: carga un restaurante, sus sucursales y su menú desde un JSON.
 *
 * Uso:
 *   npm run db:seed                              (usa ./menu-crunchi.json)
 *   npx prisma db seed -- --menu otro-menu.json  (otro restaurante)
 *
 * Es idempotente: se puede correr cuantas veces sea necesario. Todo se hace con
 * upsert por llaves naturales (slug, nombre, clave). Lo que ya no aparece en el
 * JSON se marca como inactivo (no se borra, porque puede haber pedidos que lo usen).
 */
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Prisma, PrismaClient } from '@prisma/client';
import { z } from 'zod';
import { parsearHorario } from '../src/common/horario';
import { hashPassword } from '../src/common/password';

// Categorías cuyos productos aceptan los "extras_para_rollos" (si el JSON no indica "es_rollo").
const CATEGORIAS_ROLLO_POR_DEFECTO = [
  'Empanizados',
  'Empanizados con queso spicy',
  'Empanizados en tocino',
  'Empanizados en alga',
  'Naturales',
  'Horneados',
];
const POR_CONFIRMAR = /POR CONFIRMAR/i;

// ───────────────────────── Validación del JSON ─────────────────────────

const precio = z.number().nonnegative();

const menuSchema = z.object({
  restaurante: z.object({
    nombre: z.string().min(1),
    slug: z.string().regex(/^[a-z0-9-]+$/, 'slug solo admite minúsculas, números y guiones'),
    ciudad: z.string().optional(),
    whatsapp_actual: z.string().optional(),
    costo_envio_default: precio,
    fuente_menu: z.string().url().optional(),
    // Datos para pagar por transferencia; Mantha se los manda al cliente cuando elige ese pago.
    transferencia: z
      .object({
        banco: z.string().min(1),
        titular: z.string().min(1),
        clabe: z.string().regex(/^\d{18}$/, 'la CLABE lleva 18 dígitos').optional(),
        cuenta: z.string().optional(),
        tarjeta: z.string().optional(),
        nota: z.string().optional(),
      })
      .optional(),
    nota: z.string().optional(),
  }),
  sucursales: z
    .array(
      z.object({
        nombre: z.string().min(1),
        horario: z.string().min(1),
        dias: z.string().default('Todos los días'),
        telefonos: z.array(z.string()).default([]),
        activa: z.boolean(),
      }),
    )
    .min(1),
  grupos_opciones: z.record(
    z.object({
      nombre: z.string().min(1),
      obligatorio: z.boolean().default(true),
      opciones: z.array(z.string().min(1)).min(1),
      nota: z.string().optional(),
    }),
  ),
  extras_para_rollos: z.object({
    nota: z.string().optional(),
    opciones: z.array(z.object({ nombre: z.string().min(1), precio })),
  }),
  categorias: z
    .array(
      z.object({
        nombre: z.string().min(1),
        es_rollo: z.boolean().optional(),
        // Grupos de opciones que aplican a todos los productos de la categoría (p. ej. "alga" en los rollos)
        grupos: z.array(z.string()).optional(),
        productos: z.array(
          z.object({
            nombre: z.string().min(1),
            precio,
            descripcion: z.string().optional(),
            grupos: z.array(z.string()).optional(),
            extras_permitidos: z.array(z.string()).optional(),
            activo: z.boolean().optional(),
            nota: z.string().optional(),
          }),
        ),
      }),
    )
    .min(1),
});

type MenuJson = z.infer<typeof menuSchema>;

function leerMenu(): { ruta: string; menu: MenuJson } {
  const idx = process.argv.indexOf('--menu');
  const archivo = idx >= 0 ? process.argv[idx + 1] : process.env.MENU_JSON_PATH;
  const ruta = resolve(archivo ?? 'menu-crunchi.json');
  const crudo: unknown = JSON.parse(readFileSync(ruta, 'utf8'));
  const resultado = menuSchema.safeParse(crudo);
  if (!resultado.success) {
    const errores = resultado.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`);
    throw new Error(`El archivo ${ruta} no es válido:\n${errores.join('\n')}`);
  }
  validarReferencias(resultado.data);
  return { ruta, menu: resultado.data };
}

/** Revisa que los grupos/extras referenciados existan y que no haya nombres duplicados. */
function validarReferencias(menu: MenuJson): void {
  const errores: string[] = [];
  const extras = new Set(menu.extras_para_rollos.opciones.map((e) => e.nombre));
  const vistos = new Set<string>();
  for (const cat of menu.categorias) {
    for (const g of cat.grupos ?? []) {
      if (!menu.grupos_opciones[g]) errores.push(`La categoría "${cat.nombre}" usa el grupo inexistente "${g}"`);
    }
    for (const p of cat.productos) {
      const clave = p.nombre.toLowerCase();
      if (vistos.has(clave)) errores.push(`Producto duplicado: "${p.nombre}"`);
      vistos.add(clave);
      for (const g of p.grupos ?? []) {
        if (!menu.grupos_opciones[g]) errores.push(`"${p.nombre}" usa el grupo inexistente "${g}"`);
      }
      for (const e of p.extras_permitidos ?? []) {
        if (!extras.has(e)) errores.push(`"${p.nombre}" usa el extra inexistente "${e}"`);
      }
    }
  }
  if (!menu.sucursales.some((s) => s.activa)) errores.push('Debe haber al menos una sucursal activa');
  if (errores.length) throw new Error(`Errores en el menú:\n  - ${errores.join('\n  - ')}`);
}

// ─────────────────────────────── Seed ───────────────────────────────

const prisma = new PrismaClient();
const pendientes: string[] = [];

async function main(): Promise<void> {
  const { ruta, menu } = leerMenu();
  console.log(`📄 Leyendo ${ruta}`);

  const restaurante = await seedRestaurante(menu);
  console.log(`🏪 Restaurante: ${restaurante.nombre} (${restaurante.slug})`);

  await seedSucursales(restaurante.id, menu);
  const grupos = await seedGrupos(restaurante.id, menu);
  const extras = await seedExtras(restaurante.id, menu);
  await seedMenu(restaurante.id, menu, grupos, extras);

  await imprimirResumen(restaurante.id);
}

async function seedRestaurante(menu: MenuJson) {
  const r = menu.restaurante;
  const datos = {
    nombre: r.nombre,
    ciudad: r.ciudad ?? null,
    whatsappNumeroVisible: r.whatsapp_actual ?? null,
    costoEnvioDefault: r.costo_envio_default,
    fuenteMenu: r.fuente_menu ?? null,
    datosTransferencia: r.transferencia ?? Prisma.DbNull,
    notas: r.nota ?? null,
  };
  const existente = await prisma.restaurante.findUnique({ where: { slug: r.slug } });
  if (existente) {
    // La contraseña del panel, el phone_number_id y la flotilla se administran fuera del JSON.
    return prisma.restaurante.update({ where: { id: existente.id }, data: datos });
  }

  let password = process.env.PANEL_PASSWORD_INICIAL;
  if (!password) {
    password = randomBytes(6).toString('base64url');
    console.log(`🔑 Contraseña generada para el panel de ${r.nombre}: ${password}  (guárdala)`);
  }
  return prisma.restaurante.create({
    data: {
      ...datos,
      slug: r.slug,
      panelPasswordHash: await hashPassword(password),
      whatsappPhoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || null,
      mensajeTiendaEnLinea: r.fuente_menu ? `Hola, vengo de ${new URL(r.fuente_menu).host}` : null,
    },
  });
}

async function seedSucursales(restauranteId: string, menu: MenuJson): Promise<void> {
  for (const s of menu.sucursales) {
    const { apertura, cierre } = parsearHorario(s.horario);
    const datos = {
      horarioTexto: s.horario,
      horaApertura: apertura,
      horaCierre: cierre,
      dias: s.dias,
      telefonos: s.telefonos,
      activa: s.activa,
    };
    // latitud/longitud no se tocan: se capturan aparte y deben sobrevivir a re-seeds
    await prisma.sucursal.upsert({
      where: { restauranteId_nombre: { restauranteId, nombre: s.nombre } },
      update: datos,
      create: { restauranteId, nombre: s.nombre, ...datos },
    });
  }
  await prisma.sucursal.updateMany({
    where: { restauranteId, nombre: { notIn: menu.sucursales.map((s) => s.nombre) } },
    data: { activa: false },
  });
}

async function seedGrupos(restauranteId: string, menu: MenuJson): Promise<Map<string, string>> {
  const ids = new Map<string, string>();
  for (const [clave, g] of Object.entries(menu.grupos_opciones)) {
    const porConfirmar = !!g.nota && POR_CONFIRMAR.test(g.nota);
    if (porConfirmar) pendientes.push(`Grupo "${g.nombre}" (${clave}): ${g.nota}`);
    const datos = { nombre: g.nombre, obligatorio: g.obligatorio, activo: true, porConfirmar, nota: g.nota ?? null };
    const grupo = await prisma.grupoOpciones.upsert({
      where: { restauranteId_clave: { restauranteId, clave } },
      update: datos,
      create: { restauranteId, clave, ...datos },
    });
    ids.set(clave, grupo.id);

    await prisma.$transaction([
      ...g.opciones.map((nombre, orden) =>
        prisma.opcion.upsert({
          where: { grupoId_nombre: { grupoId: grupo.id, nombre } },
          update: { orden, activa: true },
          create: { grupoId: grupo.id, nombre, orden },
        }),
      ),
      prisma.opcion.updateMany({
        where: { grupoId: grupo.id, nombre: { notIn: g.opciones } },
        data: { activa: false },
      }),
    ]);
  }
  await prisma.grupoOpciones.updateMany({
    where: { restauranteId, clave: { notIn: [...ids.keys()] } },
    data: { activo: false },
  });
  return ids;
}

interface ExtraSeed {
  id: string;
  soloNaturales: boolean;
}

async function seedExtras(restauranteId: string, menu: MenuJson): Promise<Map<string, ExtraSeed>> {
  const ids = new Map<string, ExtraSeed>();
  const opciones = menu.extras_para_rollos.opciones;
  for (const [orden, e] of opciones.entries()) {
    const soloNaturales = /rollos naturales/i.test(e.nombre);
    const datos = { precio: e.precio, orden, soloNaturales, activo: true };
    const extra = await prisma.extra.upsert({
      where: { restauranteId_nombre: { restauranteId, nombre: e.nombre } },
      update: datos,
      create: { restauranteId, nombre: e.nombre, ...datos },
    });
    ids.set(e.nombre, { id: extra.id, soloNaturales });
  }
  await prisma.extra.updateMany({
    where: { restauranteId, nombre: { notIn: opciones.map((e) => e.nombre) } },
    data: { activo: false },
  });
  return ids;
}

async function seedMenu(
  restauranteId: string,
  menu: MenuJson,
  grupos: Map<string, string>,
  extras: Map<string, ExtraSeed>,
): Promise<void> {
  // La nota de extras_para_rollos aplica a los extras asignados explícitamente (promociones)
  const notaExtras = menu.extras_para_rollos.nota;
  const extrasExplicitosPorConfirmar = !!notaExtras && POR_CONFIRMAR.test(notaExtras);
  if (extrasExplicitosPorConfirmar) pendientes.push(`Extras: ${notaExtras}`);

  const nombresProductos: string[] = [];

  for (const [ordenCat, cat] of menu.categorias.entries()) {
    const esRollo = cat.es_rollo ?? CATEGORIAS_ROLLO_POR_DEFECTO.includes(cat.nombre);
    const esNatural = /naturales/i.test(cat.nombre);
    const categoria = await prisma.categoria.upsert({
      where: { restauranteId_nombre: { restauranteId, nombre: cat.nombre } },
      update: { orden: ordenCat, activa: true, esRollo },
      create: { restauranteId, nombre: cat.nombre, orden: ordenCat, esRollo },
    });

    for (const [orden, p] of cat.productos.entries()) {
      nombresProductos.push(p.nombre);

      // Extras: si el producto lista "extras_permitidos" se ofrecen solo esos;
      // si no, y la categoría es de rollos, todos los extras que apliquen.
      let extrasProducto: { extraId: string; porConfirmar: boolean }[] = [];
      if (p.extras_permitidos?.length) {
        extrasProducto = p.extras_permitidos.map((nombre) => ({
          extraId: extras.get(nombre)!.id,
          porConfirmar: extrasExplicitosPorConfirmar,
        }));
      } else if (esRollo) {
        extrasProducto = [...extras.values()]
          .filter((e) => !e.soloNaturales || esNatural)
          .map((e) => ({ extraId: e.id, porConfirmar: false }));
      }

      const notas = [p.nota, p.descripcion].filter((t): t is string => !!t && POR_CONFIRMAR.test(t));
      if (extrasProducto.some((e) => e.porConfirmar)) notas.push('POR CONFIRMAR: precio de extras en este producto');
      const porConfirmar = notas.length > 0;
      if (porConfirmar) pendientes.push(`Producto "${p.nombre}": ${notas.join(' / ')}`);

      const datos = {
        categoriaId: categoria.id,
        descripcion: p.descripcion ?? null,
        precio: p.precio,
        activo: p.activo ?? true,
        orden,
        porConfirmar,
        nota: porConfirmar ? notas.join(' / ') : (p.nota ?? null),
      };
      const producto = await prisma.producto.upsert({
        where: { restauranteId_nombre: { restauranteId, nombre: p.nombre } },
        update: datos,
        create: { restauranteId, nombre: p.nombre, ...datos },
      });

      const relaciones: Prisma.PrismaPromise<unknown>[] = [
        prisma.productoGrupo.deleteMany({ where: { productoId: producto.id } }),
        prisma.productoExtra.deleteMany({ where: { productoId: producto.id } }),
      ];
      // Primero los grupos propios del producto y después los de su categoría, sin repetir.
      const clavesGrupos = [...new Set([...(p.grupos ?? []), ...(cat.grupos ?? [])])];
      if (clavesGrupos.length) {
        relaciones.push(
          prisma.productoGrupo.createMany({
            data: clavesGrupos.map((clave, i) => ({ productoId: producto.id, grupoId: grupos.get(clave)!, orden: i })),
          }),
        );
      }
      if (extrasProducto.length) {
        relaciones.push(
          prisma.productoExtra.createMany({
            data: extrasProducto.map((e) => ({ productoId: producto.id, ...e })),
          }),
        );
      }
      await prisma.$transaction(relaciones);
    }
    process.stdout.write(`  ✔ ${cat.nombre} (${cat.productos.length})\n`);
  }

  await prisma.producto.updateMany({
    where: { restauranteId, nombre: { notIn: nombresProductos } },
    data: { activo: false },
  });
  await prisma.categoria.updateMany({
    where: { restauranteId, nombre: { notIn: menu.categorias.map((c) => c.nombre) } },
    data: { activa: false },
  });
}

async function imprimirResumen(restauranteId: string): Promise<void> {
  const [categorias, productos, inactivos, grupos, extras, sucursales] = await Promise.all([
    prisma.categoria.count({ where: { restauranteId, activa: true } }),
    prisma.producto.count({ where: { restauranteId, activo: true } }),
    prisma.producto.count({ where: { restauranteId, activo: false } }),
    prisma.grupoOpciones.count({ where: { restauranteId, activo: true } }),
    prisma.extra.count({ where: { restauranteId, activo: true } }),
    prisma.sucursal.findMany({ where: { restauranteId }, orderBy: { nombre: 'asc' } }),
  ]);
  console.log('\n✅ Seed terminado');
  console.log(`   Categorías activas: ${categorias}`);
  console.log(`   Productos activos:  ${productos}${inactivos ? ` (inactivos: ${inactivos})` : ''}`);
  console.log(`   Grupos de opciones: ${grupos}`);
  console.log(`   Extras:             ${extras}`);
  for (const s of sucursales) {
    console.log(`   Sucursal ${s.activa ? '🟢' : '⚪'} ${s.nombre} (${s.horaApertura}–${s.horaCierre})`);
  }
  if (pendientes.length) {
    console.log(`\n⚠️  Pendientes POR CONFIRMAR (${pendientes.length}):`);
    for (const p of pendientes) console.log(`   - ${p}`);
  }
}

main()
  .catch((error: unknown) => {
    console.error('❌ Error en el seed:', error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
