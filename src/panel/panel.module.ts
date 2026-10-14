import { Module } from '@nestjs/common';
import { EntregasModule } from '../entregas/entregas.module';
import { NotificacionesModule } from '../notificaciones/notificaciones.module';
import { PagosModule } from '../pagos/pagos.module';
import { PedidosModule } from '../pedidos/pedidos.module';
import { PanelAuthService } from './panel-auth.service';
import { PanelController, PanelPaginaController } from './panel.controller';
import { PanelGuard } from './panel.guard';
import { PanelService } from './panel.service';

@Module({
  imports: [PedidosModule, EntregasModule, NotificacionesModule, PagosModule],
  controllers: [PanelPaginaController, PanelController],
  providers: [PanelAuthService, PanelGuard, PanelService],
})
export class PanelModule {}
