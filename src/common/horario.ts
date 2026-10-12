/**
 * Convierte un horario tipo "10:00 am - 11:00 pm" a horas de 24 h ("10:00", "23:00").
 */
export function parsearHorario(texto: string): { apertura: string; cierre: string } {
  const partes = texto.split('-').map((p) => p.trim());
  if (partes.length !== 2) {
    throw new Error(`Horario inválido: "${texto}" (se esperaba "10:00 am - 11:00 pm")`);
  }
  return { apertura: hora12a24(partes[0]!), cierre: hora12a24(partes[1]!) };
}

function hora12a24(hora: string): string {
  const match = /^(\d{1,2}):(\d{2})\s*(am|pm)$/i.exec(hora.replace(/\./g, '').trim());
  if (!match) throw new Error(`Hora inválida: "${hora}"`);
  let h = Number(match[1]);
  const m = Number(match[2]);
  const ampm = match[3]!.toLowerCase();
  if (h < 1 || h > 12 || m > 59) throw new Error(`Hora inválida: "${hora}"`);
  if (ampm === 'am' && h === 12) h = 0;
  if (ampm === 'pm' && h !== 12) h += 12;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}
