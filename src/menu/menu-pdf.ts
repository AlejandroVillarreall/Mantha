import PDFDocument from 'pdfkit';
import { Centavos, formatearDinero } from '../common/dinero';
import { Catalogo } from './catalogo';

/**
 * Menú en PDF generado desde la base de datos: siempre trae los precios vigentes
 * y no hay que mantener un archivo aparte. Usa las fuentes estándar de PDF (sin emojis).
 */

export interface DatosMenuPdf {
  restaurante: string;
  ciudad: string | null;
  sucursal: { nombre: string; horarioTexto: string; dias: string };
  costoEnvio: Centavos;
  catalogo: Catalogo;
}

const COLOR = { texto: '#1d1d1f', tenue: '#6e6e73', acento: '#c0392b', linea: '#e5e5ea' };
const MARGEN = 48;

export function generarMenuPdf(d: DatosMenuPdf): Promise<Buffer> {
  const doc = new PDFDocument({
    size: 'LETTER',
    margin: MARGEN,
    info: { Title: `Menú ${d.restaurante}`, Author: d.restaurante, Creator: 'Mantha' },
  });
  const partes: Buffer[] = [];
  doc.on('data', (p: Buffer) => partes.push(p));
  const listo = new Promise<Buffer>((resolve, reject) => {
    doc.on('end', () => resolve(Buffer.concat(partes)));
    doc.on('error', reject);
  });

  const ancho = doc.page.width - MARGEN * 2;
  const anchoPrecio = 70;
  const abajo = () => doc.page.height - MARGEN;
  const asegurarEspacio = (alto: number) => {
    if (doc.y + alto > abajo()) doc.addPage();
  };

  // Encabezado
  doc.font('Helvetica-Bold').fontSize(26).fillColor(COLOR.texto).text(d.restaurante, { align: 'center' });
  doc.font('Helvetica').fontSize(11).fillColor(COLOR.tenue);
  const subtitulo = [d.ciudad, `${d.sucursal.nombre}: ${d.sucursal.horarioTexto} (${d.sucursal.dias.toLowerCase()})`].filter(Boolean);
  doc.text(subtitulo.join(' · '), { align: 'center' });
  doc.moveDown(0.3);
  doc.fontSize(9).text(`Precios en pesos mexicanos. Envío a domicilio: ${formatearDinero(d.costoEnvio)}, puede variar según tu zona.`, {
    align: 'center',
  });
  doc.moveDown(1);

  for (const categoria of d.catalogo.categorias) {
    if (categoria.productos.length === 0) continue;
    asegurarEspacio(70); // que el título no quede solo al final de la página

    doc.font('Helvetica-Bold').fontSize(15).fillColor(COLOR.acento).text(categoria.nombre.toUpperCase(), MARGEN);
    const yLinea = doc.y + 2;
    doc.moveTo(MARGEN, yLinea).lineTo(MARGEN + ancho, yLinea).lineWidth(0.7).strokeColor(COLOR.acento).stroke();
    doc.y = yLinea + 6;

    // Lo que comparten todos los productos de la categoría (p. ej. "Alga: Con alga / Sin alga") va una sola vez arriba.
    const firma = (g: { nombre: string; opciones: string[] }) => `${g.nombre}:${g.opciones.join('|')}`;
    const [primero, ...resto] = categoria.productos;
    const comunes = (primero?.grupos ?? []).filter(
      (g) => resto.length > 0 && g.obligatorio && resto.every((p) => p.grupos.some((h) => firma(h) === firma(g))),
    );
    const firmasComunes = new Set(comunes.map(firma));
    const extras = categoria.esRollo ? (primero?.extras ?? []) : [];
    const notas = [
      ...comunes.map((g) => `${g.nombre}: ${g.opciones.join(' / ')}`),
      ...(extras.length ? [`Extras para tu rollo: ${extras.map((e) => `${e.nombre} +${formatearDinero(e.precio)}`).join(' · ')}`] : []),
    ];
    if (notas.length) {
      doc.font('Helvetica-Oblique').fontSize(8.5).fillColor(COLOR.tenue);
      doc.text(notas.join('\n'), MARGEN, doc.y, { width: ancho });
      doc.moveDown(0.4);
    }

    for (const p of categoria.productos) {
      const detalles: string[] = [];
      if (p.descripcion) detalles.push(p.descripcion);
      for (const g of p.grupos.filter((g) => g.obligatorio && !firmasComunes.has(firma(g)))) {
        detalles.push(`${g.nombre}: ${g.opciones.join(' / ')}`);
      }
      const detalle = detalles.join('  ·  ');

      doc.font('Helvetica-Bold').fontSize(10.5);
      const altoNombre = doc.heightOfString(p.nombre, { width: ancho - anchoPrecio });
      doc.font('Helvetica').fontSize(8.5);
      const altoDetalle = detalle ? doc.heightOfString(detalle, { width: ancho - anchoPrecio }) : 0;
      asegurarEspacio(altoNombre + altoDetalle + 8);

      const y = doc.y;
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor(COLOR.texto);
      doc.text(p.nombre, MARGEN, y, { width: ancho - anchoPrecio });
      const yDespues = doc.y;
      doc.text(formatearDinero(p.precio), MARGEN + ancho - anchoPrecio, y, { width: anchoPrecio, align: 'right' });
      doc.y = yDespues;
      if (detalle) {
        doc.font('Helvetica').fontSize(8.5).fillColor(COLOR.tenue).text(detalle, MARGEN, doc.y, { width: ancho - anchoPrecio });
      }
      doc.y += 6;
    }
    doc.moveDown(0.8);
  }

  doc.end();
  return listo;
}
