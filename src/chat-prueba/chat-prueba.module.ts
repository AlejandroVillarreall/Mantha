import { Module } from '@nestjs/common';
import { NucleoModule } from '../nucleo/nucleo.module';
import { RestaurantesModule } from '../restaurantes/restaurantes.module';
import { ChatPruebaController } from './chat-prueba.controller';

@Module({
  imports: [NucleoModule, RestaurantesModule],
  controllers: [ChatPruebaController],
})
export class ChatPruebaModule {}
