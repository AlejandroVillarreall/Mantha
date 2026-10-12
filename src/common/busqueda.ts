/**
 * Coincidencia aproximada de nombres: "cordon blue" → "Promo Cordon Blue", "tampico picoso" → "Tampico spicy".
 * Sin dependencias: normaliza (minúsculas, sin acentos ni signos) y compara palabra por palabra
 * con distancia de Levenshtein, para tolerar faltas de ortografía ("kany lite", "yakimeshi").
 */

const PALABRAS_VACIAS = new Set(['de', 'del', 'la', 'el', 'los', 'las', 'con', 'y', 'en', 'a', 'al', 'un', 'una', 'pz', 'orden']);

const SINONIMOS: Record<string, string> = {
  picoso: 'spicy',
  picosa: 'spicy',
  enchilado: 'spicy',
  boneles: 'boneless',
};

export function normalizar(texto: string): string {
  return texto
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ+]+/g, ' ')
    .trim();
}

function palabras(texto: string): string[] {
  return normalizar(texto)
    .split(' ')
    .filter((p) => p && !PALABRAS_VACIAS.has(p))
    .map((p) => SINONIMOS[p] ?? p)
    .map(singular);
}

/** "rollos" → "rollo", "camarones" → "camaron" (suficiente para comparar). */
function singular(p: string): string {
  if (p.length > 4 && p.endsWith('es') && !p.endsWith('ses')) return p.slice(0, -2);
  if (p.length > 3 && p.endsWith('s') && !p.endsWith('ss')) return p.slice(0, -1);
  return p;
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  let previa = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const actual = [i];
    for (let j = 1; j <= b.length; j++) {
      const costo = a[i - 1] === b[j - 1] ? 0 : 1;
      actual[j] = Math.min(actual[j - 1]! + 1, previa[j]! + 1, previa[j - 1]! + costo);
    }
    previa = actual;
  }
  return previa[b.length]!;
}

/** Parecido entre dos palabras, de 0 a 1. Las palabras cortas exigen coincidencia exacta o de prefijo. */
function parecidoPalabra(a: string, b: string): number {
  if (a === b) return 1;
  if (a.length >= 3 && b.startsWith(a)) return 0.9;
  if (b.length >= 3 && a.startsWith(b)) return 0.85;
  const largo = Math.max(a.length, b.length);
  if (largo <= 3) return 0;
  const similitud = 1 - levenshtein(a, b) / largo;
  return similitud >= (largo >= 5 ? 0.6 : 0.7) ? similitud : 0;
}

/**
 * Puntaje de 0 a 1. Pesa más que todas las palabras de la búsqueda aparezcan en el nombre
 * (cobertura de la búsqueda) que el que el nombre tenga palabras de más (cobertura del nombre).
 */
export function puntaje(busqueda: string, nombre: string): number {
  const nb = normalizar(busqueda);
  const nn = normalizar(nombre);
  if (!nb || !nn) return 0;
  if (nb === nn) return 1;

  const pb = palabras(busqueda);
  const pn = palabras(nombre);
  if (pb.length === 0 || pn.length === 0) return 0;

  const usadas = new Set<number>();
  let sumaBusqueda = 0;
  for (const p of pb) {
    let mejor = 0;
    let indice = -1;
    pn.forEach((q, i) => {
      if (usadas.has(i)) return;
      const s = parecidoPalabra(p, q);
      if (s > mejor) {
        mejor = s;
        indice = i;
      }
    });
    if (indice >= 0) usadas.add(indice);
    sumaBusqueda += mejor;
  }
  const coberturaBusqueda = sumaBusqueda / pb.length;
  const coberturaNombre = usadas.size / pn.length;
  return 0.97 * (0.85 * coberturaBusqueda + 0.15 * coberturaNombre);
}

export interface ResultadoBusqueda<T> {
  /** Mejor coincidencia si es suficientemente buena y no hay empate con otra. */
  encontrado: T | null;
  /** Hasta 5 nombres parecidos, de mayor a menor puntaje (para sugerir). */
  parecidos: T[];
  /** Hay varias coincidencias casi igual de buenas: conviene preguntarle al cliente. */
  ambiguo: boolean;
}

const UMBRAL = 0.6;
const MARGEN_EMPATE = 0.04;

export function buscar<T>(busqueda: string, elementos: readonly T[], nombreDe: (e: T) => string): ResultadoBusqueda<T> {
  const ordenados = elementos
    .map((e) => ({ e, s: puntaje(busqueda, nombreDe(e)) }))
    .filter((r) => r.s > 0.3)
    .sort((a, b) => b.s - a.s);

  const parecidos = ordenados.slice(0, 5).map((r) => r.e);
  const [primero, segundo] = ordenados;
  if (!primero || primero.s < UMBRAL) return { encontrado: null, parecidos, ambiguo: false };
  if (primero.s === 1) return { encontrado: primero.e, parecidos, ambiguo: false };
  if (segundo && primero.s - segundo.s < MARGEN_EMPATE) {
    return { encontrado: null, parecidos: ordenados.filter((r) => primero.s - r.s < 0.1).slice(0, 5).map((r) => r.e), ambiguo: true };
  }
  return { encontrado: primero.e, parecidos, ambiguo: false };
}
