import { Module } from '@nestjs/common';
import { WhatsappApiService } from './whatsapp-api.service';

/** Solo el envío por la Cloud API (sin el webhook), para que lo usen también los avisos del panel. */
@Module({
  providers: [WhatsappApiService],
  exports: [WhatsappApiService],
})
export class WhatsappApiModule {}
