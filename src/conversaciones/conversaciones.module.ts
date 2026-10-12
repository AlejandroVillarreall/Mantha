import { Module } from '@nestjs/common';
import { ConversacionesService } from './conversaciones.service';

@Module({
  providers: [ConversacionesService],
  exports: [ConversacionesService],
})
export class ConversacionesModule {}
