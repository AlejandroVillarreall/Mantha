import { Module } from '@nestjs/common';
import { EntregasService } from './entregas.service';

@Module({
  providers: [EntregasService],
  exports: [EntregasService],
})
export class EntregasModule {}
