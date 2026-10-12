import { Controller, Get, Param } from '@nestjs/common';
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

  @Get('por-confirmar')
  async porConfirmar(@Param('slug') slug: string) {
    const restaurante = await this.restaurantes.obtenerPorSlug(slug);
    return this.menu.porConfirmar(restaurante.id);
  }
}
