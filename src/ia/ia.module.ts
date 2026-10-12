import { Module } from '@nestjs/common';
import { EntregasModule } from '../entregas/entregas.module';
import { PedidosModule } from '../pedidos/pedidos.module';
import { HerramientasService } from './herramientas.service';
import { IaService } from './ia.service';

@Module({
  imports: [EntregasModule, PedidosModule],
  providers: [IaService, HerramientasService],
  exports: [IaService, HerramientasService],
})
export class IaModule {}
