import { Controller, Get, Header, Param, StreamableFile } from '@nestjs/common';
import { RestaurantesService } from '../restaurantes/restaurantes.service';
import { MenuService } from './menu.service';

@Controller('api/restaurantes/:slug/menu')
export class MenuController {
  constructor(
    private readonly restaurantes: RestaurantesService,
    private readonly menu: MenuService,
  ) {}

  @Get()
  async obtener(@Param('slug') slug: string) {
    const restaurante = await this.restaurantes.obtenerPorSlug(slug);
    return this.menu.obtenerMenu(restaurante.id);
  }

  /** Menú en PDF (el que Mantha le manda al cliente). */
  @Get('pdf')
  @Header('Content-Type', 'application/pdf')
  @Header('Cache-Control', 'public, max-age=300')
  async pdf(@Param('slug') slug: string): Promise<StreamableFile> {
    const restaurante = await this.restaurantes.obtenerPorSlug(slug);
    const pdf = await this.menu.menuPdf(restaurante.id);
    return new StreamableFile(pdf, { disposition: `inline; filename="menu-${restaurante.slug}.pdf"` });
  }

  @Get('por-confirmar')
  async porConfirmar(@Param('slug') slug: string) {
    const restaurante = await this.restaurantes.obtenerPorSlug(slug);
    return this.menu.porConfirmar(restaurante.id);
  }
}
