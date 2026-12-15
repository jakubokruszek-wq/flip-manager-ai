export type InvestmentReport = {
  coverId: string | null;
  photoIds: string[];
  scope: string;
  lessons: string;
  costsComplete: boolean;
  milestones: { date: string; title: string }[];
};
export function emptyReport(): InvestmentReport {
  return { coverId: null, photoIds: [], scope: '', lessons: '', costsComplete: false, milestones: [] };
}
export function parseReport(value: unknown): InvestmentReport | undefined {
  if (value === undefined) return;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw Error('Nieprawidłowe podsumowanie inwestycji.');
  const r = value as Record<string, unknown>;
  const text = (v: unknown, max: number) => { if (typeof v !== 'string' || v.length > max) throw Error('Za długi lub nieprawidłowy tekst raportu.'); return v.trim(); };
  const id = (v: unknown) => { const s = text(v, 36); if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)) throw Error('Nieprawidłowe zdjęcie raportu.'); return s; };
  if (!Array.isArray(r.photoIds) || r.photoIds.length > 60 || !Array.isArray(r.milestones) || r.milestones.length > 40 || typeof r.costsComplete !== 'boolean') throw Error('Nieprawidłowa lista zdjęć lub etapów raportu.');
  const photoIds = r.photoIds.map(id);
  if (new Set(photoIds).size !== photoIds.length) throw Error('Zdjęcie w raporcie występuje więcej niż raz.');
  const milestones = r.milestones.map(item => {
    if (!item || typeof item !== 'object') throw Error('Nieprawidłowy etap inwestycji.');
    const m = item as Record<string, unknown>, date = text(m.date, 10), title = text(m.title, 150);
    if (!title || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0, 10) !== date) throw Error('Etap wymaga poprawnej daty i opisu.');
    return { date, title };
  });
  return { coverId: r.coverId === null ? null : id(r.coverId), photoIds, scope: text(r.scope, 4000), lessons: text(r.lessons, 6000), costsComplete: r.costsComplete, milestones };
}
