// La misma hora que abierta() en firestore.rules: 31 de diciembre, 12:00 UTC.
export const apertura = (anio) => new Date(Date.UTC(anio, 11, 31, 12));

export const filtrar = (propositos, filtro) =>
  propositos.filter((p) => filtro === 'todos' || (filtro === 'cumplidos') === !!p.cumplidoEl);

export function conteo(propositos) {
  const total = propositos.length;
  const hechos = filtrar(propositos, 'cumplidos').length;
  if (!total) return 'Esta página está en blanco';
  if (hechos === total) return total === 1 ? 'Cumplido el único propósito' : `Cumplidos los ${total}`;
  return `${hechos} de ${total} ${hechos === 1 ? 'cumplido' : 'cumplidos'}`;
}

// Hacia atrás siempre queda una página libre para cargar un año más; hacia adelante, el próximo solo en diciembre.
export function rangoAnios(propositos, hoy) {
  const actual = hoy.getFullYear();
  const anios = propositos.map((p) => p.anio);
  return {
    min: Math.max(2000, Math.min(actual, ...anios) - 1),
    max: Math.max(actual + (hoy.getMonth() === 11 ? 1 : 0), ...anios),
  };
}

// La portada de un propósito: la foto más reciente, con preferencia por la del momento en que se logró.
export const portada = (fotos) =>
  fotos.findLast((f) => f.tipo === 'logro') ?? fotos.at(-1);
