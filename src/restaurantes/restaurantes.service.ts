import { Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class RestaurantesService {
  constructor(private readonly prisma: PrismaService) {}

  /** Datos públicos del restaurante (sin hash de contraseña). */
  async obtenerPorSlug(slug: string) {
    const restaurante = await this.prisma.restaurante.findUnique({
      where: { slug },
      omit: { panelPasswordHash: true },
      include: { sucursales: { orderBy: { nombre: 'asc' } } },
    });
    if (!restaurante) throw new NotFoundException(`No existe el restaurante "${slug}"`);
    return restaurante;
  }

  listar() {
    return this.prisma.restaurante.findMany({
      where: { activo: true },
      select: { id: true, nombre: true, slug: true, ciudad: true },
      orderBy: { nombre: 'asc' },
    });
  }

  /** Sucursales que atienden pedidos. Mientras haya una sola, todos los pedidos van a ella. */
  sucursalesActivas(restauranteId: string) {
    return this.prisma.sucursal.findMany({
      where: { restauranteId, activa: true },
      orderBy: { nombre: 'asc' },
    });
  }
}
