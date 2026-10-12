# Mantha

> Mantha, la que escucha tus pedidos.

Sistema de pedidos por WhatsApp con IA para restaurantes (multi-restaurante). Primer restaurante: Crunchi Sushi.

## Requisitos
- Node.js 20+
- Proyecto de Supabase (PostgreSQL)

## Puesta en marcha
```bash
npm install
cp .env.example .env          # llena DATABASE_URL, DIRECT_URL y PANEL_PASSWORD_INICIAL
npm run db:migrate:deploy     # crea las tablas
npm run db:seed               # carga restaurante, sucursales y menú desde menu-crunchi.json
npm run start:dev
```

## Actualizar el menú
Edita `menu-crunchi.json` y vuelve a correr `npm run db:seed`. El seed hace upsert: actualiza precios y
descripciones, agrega lo nuevo y marca como inactivo lo que ya no esté en el JSON (no borra nada).

Otro restaurante: `npx prisma db seed -- --menu otro-restaurante.json`.

Los rollos aceptan los `extras_para_rollos` según su categoría (lista en `prisma/seed.ts`,
o `"es_rollo": true` en la categoría del JSON). Si un producto tiene `extras_permitidos`, solo se ofrecen esos.

## Endpoints (fase 1)
- `GET /health`
- `GET /api/restaurantes`
- `GET /api/restaurantes/:slug`
- `GET /api/restaurantes/:slug/menu`
- `GET /api/restaurantes/:slug/menu/por-confirmar`
