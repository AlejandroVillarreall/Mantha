import { join } from 'node:path';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ServeStaticModule } from '@nestjs/serve-static';
import { AppController } from './app.controller';
import { ChatPruebaModule } from './chat-prueba/chat-prueba.module';
import { validarEnv } from './config/env';
import { MenuModule } from './menu/menu.module';
import { PanelModule } from './panel/panel.module';
import { PrismaModule } from './prisma/prisma.module';
import { RestaurantesModule } from './restaurantes/restaurantes.module';
import { WhatsappModule } from './whatsapp/whatsapp.module';

// Páginas HTML simples en /public (relativo a dist/ al compilar y a src/ en desarrollo)
const PUBLIC = join(__dirname, '..', 'public');

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validarEnv }),
    ServeStaticModule.forRoot({ rootPath: join(PUBLIC, 'chat'), serveRoot: '/chat' }),
    PrismaModule,
    RestaurantesModule,
    MenuModule,
    ChatPruebaModule,
    PanelModule,
    WhatsappModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
