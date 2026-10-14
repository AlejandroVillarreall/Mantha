import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestExpressApplication } from '@nestjs/platform-express';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  // rawBody: el webhook de WhatsApp valida la firma X-Hub-Signature-256 sobre el cuerpo tal cual llegó.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  // El chat de prueba manda fotos de comprobantes en base64 (hasta 5 MB → ~7 MB en JSON).
  app.useBodyParser('json', { limit: '8mb' });
  app.enableShutdownHooks();
  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, '0.0.0.0');
  Logger.log(`Mantha escuchando en http://localhost:${port}`, 'Bootstrap');
}

void bootstrap();
