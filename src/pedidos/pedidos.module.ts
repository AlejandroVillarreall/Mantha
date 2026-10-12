import { Module } from '@nestjs/common';
import { EntregasModule } from '../entregas/entregas.module';
import { PedidosService } from './pedidos.service';

@Module({
  imports: [EntregasModule],
  providers: [PedidosService],
  exports: [PedidosService],
})
export class PedidosModule {}
