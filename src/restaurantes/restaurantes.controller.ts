import { Controller, Get, Param } from '@nestjs/common';
import { RestaurantesService } from './restaurantes.service';

@Controller('api/restaurantes')
export class RestaurantesController {
  constructor(private readonly restaurantes: RestaurantesService) {}

  @Get()
  listar() {
    return this.restaurantes.listar();
  }

  @Get(':slug')
  obtener(@Param('slug') slug: string) {
    return this.restaurantes.obtenerPorSlug(slug);
  }
}
