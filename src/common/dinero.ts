import { Prisma } from '@prisma/client';

/**
 * El dinero se maneja en centavos (enteros) para no arrastrar errores de punto flotante.
 * La base de datos guarda Decimal(10, 2).
 */
export type Centavos = number;

export function aCentavos(valor: Prisma.Decimal | number | string): Centavos {
  return Math.round(Number(valor) * 100);
}

export function aDecimal(centavos: Centavos): Prisma.Decimal {
  return new Prisma.Decimal(centavos).div(100);
}

/** 18900 → "$189", 18950 → "$189.50", 125000 → "$1,250" */
export function formatearDinero(centavos: Centavos): string {
  const pesos = centavos / 100;
  const decimales = centavos % 100 === 0 ? 0 : 2;
  return `$${pesos.toLocaleString('es-MX', { minimumFractionDigits: decimales, maximumFractionDigits: 2 })}`;
}
