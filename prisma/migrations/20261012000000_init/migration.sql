-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Canal" AS ENUM ('whatsapp', 'chat_prueba');

-- CreateEnum
CREATE TYPE "EstadoConversacion" AS ENUM ('activa', 'esperando_persona', 'cerrada');

-- CreateEnum
CREATE TYPE "EstadoPedido" AS ENUM ('nuevo', 'en_preparacion', 'listo_o_en_camino', 'entregado', 'cancelado');

-- CreateEnum
CREATE TYPE "TipoEntrega" AS ENUM ('domicilio', 'recoger');

-- CreateEnum
CREATE TYPE "FormaPago" AS ENUM ('efectivo', 'transferencia');

-- CreateTable
CREATE TABLE "restaurantes" (
    "id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "ciudad" TEXT,
    "zona_horaria" TEXT NOT NULL DEFAULT 'America/Mazatlan',
    "whatsapp_phone_number_id" TEXT,
    "whatsapp_numero_visible" TEXT,
    "panel_password_hash" TEXT NOT NULL,
    "costo_envio_default" DECIMAL(10,2) NOT NULL DEFAULT 50,
    "nombre_flotilla" TEXT,
    "mensaje_tienda_en_linea" TEXT,
    "fuente_menu" TEXT,
    "notas" TEXT,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "ultimo_folio" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "restaurantes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sucursales" (
    "id" TEXT NOT NULL,
    "restaurante_id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "horario_texto" TEXT NOT NULL,
    "hora_apertura" TEXT NOT NULL,
    "hora_cierre" TEXT NOT NULL,
    "dias" TEXT NOT NULL DEFAULT 'Todos los días',
    "telefonos" TEXT[],
    "activa" BOOLEAN NOT NULL DEFAULT false,
    "latitud" DOUBLE PRECISION,
    "longitud" DOUBLE PRECISION,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sucursales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "categorias" (
    "id" TEXT NOT NULL,
    "restaurante_id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "activa" BOOLEAN NOT NULL DEFAULT true,
    "es_rollo" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "categorias_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "productos" (
    "id" TEXT NOT NULL,
    "restaurante_id" TEXT NOT NULL,
    "categoria_id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "descripcion" TEXT,
    "precio" DECIMAL(10,2) NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "por_confirmar" BOOLEAN NOT NULL DEFAULT false,
    "nota" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "productos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "grupos_opciones" (
    "id" TEXT NOT NULL,
    "restaurante_id" TEXT NOT NULL,
    "clave" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "obligatorio" BOOLEAN NOT NULL DEFAULT true,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "por_confirmar" BOOLEAN NOT NULL DEFAULT false,
    "nota" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "grupos_opciones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "opciones" (
    "id" TEXT NOT NULL,
    "grupo_id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "activa" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "opciones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "productos_grupos" (
    "producto_id" TEXT NOT NULL,
    "grupo_id" TEXT NOT NULL,
    "orden" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "productos_grupos_pkey" PRIMARY KEY ("producto_id","grupo_id")
);

-- CreateTable
CREATE TABLE "extras" (
    "id" TEXT NOT NULL,
    "restaurante_id" TEXT NOT NULL,
    "nombre" TEXT NOT NULL,
    "precio" DECIMAL(10,2) NOT NULL,
    "activo" BOOLEAN NOT NULL DEFAULT true,
    "orden" INTEGER NOT NULL DEFAULT 0,
    "solo_naturales" BOOLEAN NOT NULL DEFAULT false,
    "por_confirmar" BOOLEAN NOT NULL DEFAULT false,
    "nota" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "extras_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "productos_extras" (
    "producto_id" TEXT NOT NULL,
    "extra_id" TEXT NOT NULL,
    "por_confirmar" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "productos_extras_pkey" PRIMARY KEY ("producto_id","extra_id")
);

-- CreateTable
CREATE TABLE "conversaciones" (
    "id" TEXT NOT NULL,
    "restaurante_id" TEXT NOT NULL,
    "canal" "Canal" NOT NULL,
    "cliente_id" TEXT NOT NULL,
    "estado" "EstadoConversacion" NOT NULL DEFAULT 'activa',
    "carrito" JSONB NOT NULL DEFAULT '[]',
    "datos_cliente" JSONB NOT NULL DEFAULT '{}',
    "historial" JSONB NOT NULL DEFAULT '[]',
    "ultimo_mensaje_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "conversaciones_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pedidos" (
    "id" TEXT NOT NULL,
    "restaurante_id" TEXT NOT NULL,
    "sucursal_id" TEXT NOT NULL,
    "conversacion_id" TEXT,
    "folio" INTEGER NOT NULL,
    "estado" "EstadoPedido" NOT NULL DEFAULT 'nuevo',
    "canal" "Canal" NOT NULL,
    "cliente_nombre" TEXT NOT NULL,
    "cliente_telefono" TEXT,
    "tipo_entrega" "TipoEntrega" NOT NULL,
    "subtotal" DECIMAL(10,2) NOT NULL,
    "costo_envio" DECIMAL(10,2) NOT NULL DEFAULT 0,
    "total" DECIMAL(10,2) NOT NULL,
    "forma_pago" "FormaPago" NOT NULL,
    "paga_con" DECIMAL(10,2),
    "cambio" DECIMAL(10,2),
    "notas" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pedidos_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pedido_items" (
    "id" TEXT NOT NULL,
    "pedido_id" TEXT NOT NULL,
    "producto_id" TEXT,
    "nombre" TEXT NOT NULL,
    "cantidad" INTEGER NOT NULL,
    "precio_unitario" DECIMAL(10,2) NOT NULL,
    "opciones" JSONB NOT NULL DEFAULT '[]',
    "extras" JSONB NOT NULL DEFAULT '[]',
    "importe" DECIMAL(10,2) NOT NULL,
    "notas" TEXT,

    CONSTRAINT "pedido_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "entregas" (
    "id" TEXT NOT NULL,
    "pedido_id" TEXT NOT NULL,
    "latitud" DOUBLE PRECISION,
    "longitud" DOUBLE PRECISION,
    "direccion" TEXT,
    "referencias" TEXT,
    "enviado_a_flotilla_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "entregas_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mensajes_procesados" (
    "id" TEXT NOT NULL,
    "restaurante_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mensajes_procesados_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "restaurantes_slug_key" ON "restaurantes"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "restaurantes_whatsapp_phone_number_id_key" ON "restaurantes"("whatsapp_phone_number_id");

-- CreateIndex
CREATE UNIQUE INDEX "sucursales_restaurante_id_nombre_key" ON "sucursales"("restaurante_id", "nombre");

-- CreateIndex
CREATE INDEX "categorias_restaurante_id_activa_orden_idx" ON "categorias"("restaurante_id", "activa", "orden");

-- CreateIndex
CREATE UNIQUE INDEX "categorias_restaurante_id_nombre_key" ON "categorias"("restaurante_id", "nombre");

-- CreateIndex
CREATE INDEX "productos_restaurante_id_activo_idx" ON "productos"("restaurante_id", "activo");

-- CreateIndex
CREATE INDEX "productos_categoria_id_orden_idx" ON "productos"("categoria_id", "orden");

-- CreateIndex
CREATE UNIQUE INDEX "productos_restaurante_id_nombre_key" ON "productos"("restaurante_id", "nombre");

-- CreateIndex
CREATE UNIQUE INDEX "grupos_opciones_restaurante_id_clave_key" ON "grupos_opciones"("restaurante_id", "clave");

-- CreateIndex
CREATE UNIQUE INDEX "opciones_grupo_id_nombre_key" ON "opciones"("grupo_id", "nombre");

-- CreateIndex
CREATE UNIQUE INDEX "extras_restaurante_id_nombre_key" ON "extras"("restaurante_id", "nombre");

-- CreateIndex
CREATE UNIQUE INDEX "conversaciones_restaurante_id_canal_cliente_id_key" ON "conversaciones"("restaurante_id", "canal", "cliente_id");

-- CreateIndex
CREATE INDEX "pedidos_restaurante_id_estado_created_at_idx" ON "pedidos"("restaurante_id", "estado", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "pedidos_restaurante_id_folio_key" ON "pedidos"("restaurante_id", "folio");

-- CreateIndex
CREATE UNIQUE INDEX "entregas_pedido_id_key" ON "entregas"("pedido_id");

-- CreateIndex
CREATE INDEX "mensajes_procesados_created_at_idx" ON "mensajes_procesados"("created_at");

-- AddForeignKey
ALTER TABLE "sucursales" ADD CONSTRAINT "sucursales_restaurante_id_fkey" FOREIGN KEY ("restaurante_id") REFERENCES "restaurantes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "categorias" ADD CONSTRAINT "categorias_restaurante_id_fkey" FOREIGN KEY ("restaurante_id") REFERENCES "restaurantes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "productos" ADD CONSTRAINT "productos_restaurante_id_fkey" FOREIGN KEY ("restaurante_id") REFERENCES "restaurantes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "productos" ADD CONSTRAINT "productos_categoria_id_fkey" FOREIGN KEY ("categoria_id") REFERENCES "categorias"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "grupos_opciones" ADD CONSTRAINT "grupos_opciones_restaurante_id_fkey" FOREIGN KEY ("restaurante_id") REFERENCES "restaurantes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "opciones" ADD CONSTRAINT "opciones_grupo_id_fkey" FOREIGN KEY ("grupo_id") REFERENCES "grupos_opciones"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "productos_grupos" ADD CONSTRAINT "productos_grupos_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "productos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "productos_grupos" ADD CONSTRAINT "productos_grupos_grupo_id_fkey" FOREIGN KEY ("grupo_id") REFERENCES "grupos_opciones"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "extras" ADD CONSTRAINT "extras_restaurante_id_fkey" FOREIGN KEY ("restaurante_id") REFERENCES "restaurantes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "productos_extras" ADD CONSTRAINT "productos_extras_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "productos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "productos_extras" ADD CONSTRAINT "productos_extras_extra_id_fkey" FOREIGN KEY ("extra_id") REFERENCES "extras"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "conversaciones" ADD CONSTRAINT "conversaciones_restaurante_id_fkey" FOREIGN KEY ("restaurante_id") REFERENCES "restaurantes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_restaurante_id_fkey" FOREIGN KEY ("restaurante_id") REFERENCES "restaurantes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_sucursal_id_fkey" FOREIGN KEY ("sucursal_id") REFERENCES "sucursales"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedidos" ADD CONSTRAINT "pedidos_conversacion_id_fkey" FOREIGN KEY ("conversacion_id") REFERENCES "conversaciones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedido_items" ADD CONSTRAINT "pedido_items_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pedido_items" ADD CONSTRAINT "pedido_items_producto_id_fkey" FOREIGN KEY ("producto_id") REFERENCES "productos"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "entregas" ADD CONSTRAINT "entregas_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mensajes_procesados" ADD CONSTRAINT "mensajes_procesados_restaurante_id_fkey" FOREIGN KEY ("restaurante_id") REFERENCES "restaurantes"("id") ON DELETE CASCADE ON UPDATE CASCADE;
