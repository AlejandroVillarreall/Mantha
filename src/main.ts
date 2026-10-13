import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  // rawBody: el webhook de WhatsApp valida la firma X-Hub-Signature-256 sobre el cuerpo tal cual llegó.
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, '0.0.0.0');
  Logger.log(`Mantha escuchando en http://localhost:${port}`, 'Bootstrap');
}

void bootstrap();
