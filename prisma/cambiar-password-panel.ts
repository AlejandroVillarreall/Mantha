/**
 * Cambia la contraseña del panel de cocina de un restaurante.
 *   npm run panel:password -- <slug> <nueva-contraseña>
 * Las sesiones abiertas con la contraseña anterior dejan de servir.
 */
import { PrismaClient } from '@prisma/client';
import { hashPassword } from '../src/common/password';

async function main(): Promise<void> {
  const [slug, nueva] = process.argv.slice(2);
  if (!slug || !nueva) {
    console.error('Uso: npm run panel:password -- <slug> <nueva-contraseña>');
    process.exit(1);
  }
  if (nueva.length < 8) {
    console.error('La contraseña debe tener al menos 8 caracteres.');
    process.exit(1);
  }
  const prisma = new PrismaClient();
  try {
    const r = await prisma.restaurante.updateMany({ where: { slug }, data: { panelPasswordHash: await hashPassword(nueva) } });
    if (r.count === 0) {
      console.error(`No existe el restaurante "${slug}".`);
      process.exit(1);
    }
    console.log(`✅ Contraseña del panel de "${slug}" actualizada.`);
  } finally {
    await prisma.$disconnect();
  }
}

void main();
