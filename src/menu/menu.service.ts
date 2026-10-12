import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class MenuService {
  constructor(private readonly prisma: PrismaService) {}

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
