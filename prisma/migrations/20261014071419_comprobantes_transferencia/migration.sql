-- AlterTable
ALTER TABLE "restaurantes" ADD COLUMN     "datos_transferencia" JSONB;

-- CreateTable
CREATE TABLE "comprobantes_pago" (
    "id" TEXT NOT NULL,
    "restaurante_id" TEXT NOT NULL,
    "conversacion_id" TEXT,
    "pedido_id" TEXT,
    "mime" TEXT NOT NULL,
    "nombre_archivo" TEXT,
    "datos" BYTEA NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "comprobantes_pago_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "comprobantes_pago_conversacion_id_pedido_id_idx" ON "comprobantes_pago"("conversacion_id", "pedido_id");

-- CreateIndex
CREATE INDEX "comprobantes_pago_pedido_id_idx" ON "comprobantes_pago"("pedido_id");

-- AddForeignKey
ALTER TABLE "comprobantes_pago" ADD CONSTRAINT "comprobantes_pago_restaurante_id_fkey" FOREIGN KEY ("restaurante_id") REFERENCES "restaurantes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comprobantes_pago" ADD CONSTRAINT "comprobantes_pago_conversacion_id_fkey" FOREIGN KEY ("conversacion_id") REFERENCES "conversaciones"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "comprobantes_pago" ADD CONSTRAINT "comprobantes_pago_pedido_id_fkey" FOREIGN KEY ("pedido_id") REFERENCES "pedidos"("id") ON DELETE CASCADE ON UPDATE CASCADE;
