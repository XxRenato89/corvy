// Textos de cuota en español: agy y claude /usage los entregan en inglés.
const GROUPS = {
  'Gemini Models': 'Modelos Gemini',
  'Claude and GPT models': 'Claude y GPT',
  'Claude Code': 'Claude Code (suscripción)',
};

export const groupLabel = (name) => GROUPS[name] || name;

/** "Weekly limit" -> "Semanal", "Weekly Opus" -> "Semanal Opus", "5h limit" -> "Cada 5 horas". */
export function bucketLabel(label = '') {
  if (/^weekly limit$/i.test(label)) return 'Semanal';
  if (/^weekly /i.test(label)) return `Semanal ${label.slice(7)}`;
  if (/^5h limit$/i.test(label)) return 'Cada 5 horas';
  return label;
}

/** Cuándo vuelve la cuota. Sin fecha: llena si queda todo; si no, se desconoce. */
export function resetLabel(bucket) {
  if (bucket.resetIn) return `Vuelve en ${bucket.resetIn}`;
  return bucket.pct >= 100 ? 'Completa' : 'Sin fecha de reinicio';
}
