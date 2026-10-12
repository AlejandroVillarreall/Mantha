import { Module } from '@nestjs/common';
import { ConversacionesModule } from '../conversaciones/conversaciones.module';
import { IaModule } from '../ia/ia.module';
import { MenuModule } from '../menu/menu.module';
import { RestaurantesModule } from '../restaurantes/restaurantes.module';
import { NucleoService } from './nucleo.service';

@Module({
  imports: [RestaurantesModule, MenuModule, ConversacionesModule, IaModule],
  providers: [NucleoService],
  exports: [NucleoService],
})
export class NucleoModule {}
