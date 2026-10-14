import { Module } from '@nestjs/common';
import { EntregasModule } from '../entregas/entregas.module';
import { PagosModule } from '../pagos/pagos.module';
import { PedidosModule } from '../pedidos/pedidos.module';
import { HerramientasService } from './herramientas.service';
import { IaService } from './ia.service';

@Module({
  imports: [EntregasModule, PedidosModule, PagosModule],
  providers: [IaService, HerramientasService],
  exports: [IaService, HerramientasService],
})
export class IaModule {}
