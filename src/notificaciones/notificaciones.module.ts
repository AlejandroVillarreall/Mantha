import { Module } from '@nestjs/common';
import { ConversacionesModule } from '../conversaciones/conversaciones.module';
import { WhatsappApiModule } from '../whatsapp/whatsapp-api.module';
import { NotificacionesService } from './notificaciones.service';

@Module({
  imports: [ConversacionesModule, WhatsappApiModule],
  providers: [NotificacionesService],
  exports: [NotificacionesService],
})
export class NotificacionesModule {}
