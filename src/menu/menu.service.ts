import { Injectable } from '@nestjs/common';
import { aCentavos } from '../common/dinero';
import { PrismaService } from '../prisma/prisma.service';
import { Catalogo, CategoriaCatalogo } from './catalogo';
import { generarMenuPdf } from './menu-pdf';

/** El menú cambia poco (solo al correr el seed); se guarda en memoria un rato para no consultarlo en cada mensaje. */
const VIGENCIA_CATALOGO_MS = 60_000;

@Injectable()
export class MenuService {
  private readonly cache = new Map<string, { catalogo: Catalogo; expira: number }>();
  private readonly cachePdf = new Map<string, { pdf: Buffer; catalogo: Catalogo }>();

  constructor(private readonly prisma: PrismaService) {}

  /** Menú en PDF generado con los datos actuales. Se regenera solo si el catálogo cambió. */
  async menuPdf(restauranteId: string): Promise<Buffer> {
    const catalogo = await this.catalogo(restauranteId);
    const guardado = this.cachePdf.get(restauranteId);
    if (guardado?.catalogo === catalogo) return guardado.pdf;

    const restaurante = await this.prisma.restaurante.findUniqueOrThrow({
      where: { id: restauranteId },
      include: { sucursales: { where: { activa: true }, orderBy: { nombre: 'asc' }, take: 1 } },
    });
    const sucursal = restaurante.sucursales[0];
    const pdf = await generarMenuPdf({
      restaurante: restaurante.nombre,
      ciudad: restaurante.ciudad,
      sucursal: sucursal ?? { nombre: restaurante.nombre, horarioTexto: '', dias: '' },
      costoEnvio: aCentavos(restaurante.costoEnvioDefault),
      catalogo,
    });
    this.cachePdf.set(restauranteId, { pdf, catalogo });
    return pdf;
  }

  async catalogo(restauranteId: string): Promise<Catalogo> {
    const guardado = this.cache.get(restauranteId);
    if (guardado && guardado.expira > Date.now()) return guardado.catalogo;

    const menu = await this.obtenerMenu(restauranteId);
    const categorias: CategoriaCatalogo[] = menu.map((c) => ({
      nombre: c.nombre,
      esRollo: c.esRollo,
      productos: c.productos.map((p) => ({
        id: p.id,
        nombre: p.nombre,
        descripcion: p.descripcion,
        precio: aCentavos(p.precio),
        categoria: c.nombre,
        porConfirmar: p.porConfirmar,
        grupos: p.grupos.map(({ grupo }) => ({
          clave: grupo.clave,
          nombre: grupo.nombre,
          obligatorio: grupo.obligatorio,
          opciones: grupo.opciones.map((o) => o.nombre),
        })),
        extras: p.extras.map((e) => ({
          nombre: e.extra.nombre,
          precio: aCentavos(e.extra.precio),
          porConfirmar: e.porConfirmar,
        })),
      })),
    }));
    const catalogo: Catalogo = { categorias, productos: categorias.flatMap((c) => c.productos) };
    this.cache.set(restauranteId, { catalogo, expira: Date.now() + VIGENCIA_CATALOGO_MS });
    return catalogo;
  }

  /** Menú activo completo: categorías → productos → grupos obligatorios y extras permitidos. */
  obtenerMenu(restauranteId: string) {
    return this.prisma.categoria.findMany({
      where: { restauranteId, activa: true },
      orderBy: { orden: 'asc' },
      select: {
        id: true,
        nombre: true,
        esRollo: true,
        productos: {
          where: { activo: true },
          orderBy: { orden: 'asc' },
          select: {
            id: true,
            nombre: true,
            descripcion: true,
            precio: true,
            porConfirmar: true,
            nota: true,
            grupos: {
              where: { grupo: { activo: true } },
              orderBy: { orden: 'asc' },
              select: {
                grupo: {
                  select: {
                    clave: true,
                    nombre: true,
                    obligatorio: true,
                    opciones: { where: { activa: true }, orderBy: { orden: 'asc' }, select: { nombre: true } },
                  },
                },
              },
            },
            extras: {
              where: { extra: { activo: true } },
              orderBy: { extra: { orden: 'asc' } },
              select: { porConfirmar: true, extra: { select: { nombre: true, precio: true } } },
            },
          },
        },
      },
    });
  }

  /** Todo lo marcado "POR CONFIRMAR" para que el restaurante lo revise. */
  async porConfirmar(restauranteId: string) {
    const [productos, grupos, extras] = await Promise.all([
      this.prisma.producto.findMany({
        where: { restauranteId, porConfirmar: true },
        select: { nombre: true, precio: true, nota: true },
        orderBy: { nombre: 'asc' },
      }),
      this.prisma.grupoOpciones.findMany({
        where: { restauranteId, porConfirmar: true },
        select: { clave: true, nombre: true, nota: true },
      }),
      this.prisma.extra.findMany({
        where: { restauranteId, porConfirmar: true },
        select: { nombre: true, precio: true, nota: true },
      }),
    ]);
    return { productos, grupos, extras };
  }
}
