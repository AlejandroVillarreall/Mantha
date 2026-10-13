/**
 * Asigna a un restaurante el número de WhatsApp Cloud API con el que atiende Mantha.
 *   npm run whatsapp:numero -- <slug> <phone_number_id> [número visible, p. ej. "+52 667 123 4567"]
 * El phone_number_id está en Meta for Developers → tu app → WhatsApp → Configuración de la API.
 */
import { PrismaClient } from '@prisma/client';

async function main(): Promise<void> {
  const [slug, phoneNumberId, visible] = process.argv.slice(2);
  if (!slug || !phoneNumberId) {
    console.error('Uso: npm run whatsapp:numero -- <slug> <phone_number_id> [número visible]');
    process.exit(1);
  }
  if (!/^\d{6,20}$/.test(phoneNumberId)) {
    console.error('El phone_number_id son solo dígitos (no es el número de teléfono con +52).');
    process.exit(1);
  }
  const prisma = new PrismaClient();
  try {
    const otro = await prisma.restaurante.findUnique({ where: { whatsappPhoneNumberId: phoneNumberId } });
    if (otro && otro.slug !== slug) {
      console.error(`Ese phone_number_id ya está asignado a "${otro.slug}".`);
      process.exit(1);
    }
    const r = await prisma.restaurante.updateMany({
      where: { slug },
      data: { whatsappPhoneNumberId: phoneNumberId, ...(visible ? { whatsappNumeroVisible: visible } : {}) },
    });
    if (r.count === 0) {
      console.error(`No existe el restaurante "${slug}".`);
      process.exit(1);
    }
    console.log(`✅ WhatsApp de "${slug}" configurado (phone_number_id ${phoneNumberId}).`);
  } finally {
    await prisma.$disconnect();
  }
}

void main();
