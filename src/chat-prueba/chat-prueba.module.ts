import { Module } from '@nestjs/common';
import { NotificacionesModule } from '../notificaciones/notificaciones.module';
import { NucleoModule } from '../nucleo/nucleo.module';
import { PedidosModule } from '../pedidos/pedidos.module';
import { RestaurantesModule } from '../restaurantes/restaurantes.module';
import { ChatPruebaController } from './chat-prueba.controller';

@Module({
  imports: [NucleoModule, NotificacionesModule, PedidosModule, RestaurantesModule],
  controllers: [ChatPruebaController],
})
export class ChatPruebaModule {}
