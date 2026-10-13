import { Module } from '@nestjs/common';
import { NucleoModule } from '../nucleo/nucleo.module';
import { WhatsappApiModule } from './whatsapp-api.module';
import { WhatsappController } from './whatsapp.controller';
import { WhatsappService } from './whatsapp.service';

@Module({
  imports: [NucleoModule, WhatsappApiModule],
  controllers: [WhatsappController],
  providers: [WhatsappService],
})
export class WhatsappModule {}
