import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { AppController } from './app.controller';
import { validarEnv } from './config/env';
import { MenuModule } from './menu/menu.module';
import { PrismaModule } from './prisma/prisma.module';
import { RestaurantesModule } from './restaurantes/restaurantes.module';

@Module({
  imports: [
    ConfigModule.forRoot({ isGlobal: true, validate: validarEnv }),
    PrismaModule,
    RestaurantesModule,
    MenuModule,
  ],
  controllers: [AppController],
})
export class AppModule {}
