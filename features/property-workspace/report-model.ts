import { categories, totals, type Workspace, type WorkspaceFile } from './model';
import { dayDifference, flipResult } from './result-model';
export function investmentReport(w: Workspace, area: number | null, files: WorkspaceFile[]) {
  const t = totals(w), r = flipResult(w), sold = w.stage === 'sold';
  const known = (n: number | null) => n === null ? 'Do uzupełnienia' : null;
  const perM2 = (n: number | null) => n !== null && area !== null && area > 0 ? Math.round(n / area) : null;
  const missing = [!w.resultPlan && 'Pierwotny plan porównawczy', known(w.purchasePrice) && 'Cena zakupu', !w.purchaseDate && 'Data zakupu', !sold && known(w.expectedSalePrice) && 'Planowana cena sprzedaży', sold && known(w.salePrice) && 'Cena sprzedaży', sold && !w.saleDate && 'Data sprzedaży', !w.report?.costsComplete && 'Potwierdzenie kompletności kosztów'].filter((s): s is string => !!s);
  const rows = [
    { label: 'Cena zakupu', plan: r.plan?.purchasePrice ?? null, actual: w.purchasePrice, recorded: w.purchasePrice !== null },
    ...Object.entries(categories).map(([key, label]) => ({label, plan: r.plan?.budgets[key as keyof typeof categories] ?? null, actual: t.byCategory[key as keyof typeof categories], recorded: w.expenses.some(e => e.category === key) || !!w.report?.costsComplete})),
    { label: 'Cena sprzedaży', plan: r.plan?.salePrice ?? null, actual: sold ? w.salePrice : null, recorded: sold && w.salePrice !== null },
  ];
  const timeline = [
    ...(w.purchaseDate ? [{date: w.purchaseDate, title: 'Zakup mieszkania', actual: true}] : []),
    ...(w.report?.milestones ?? []).map(m => ({...m, actual: true})),
    ...(sold && w.saleDate ? [{date: w.saleDate, title: 'Sprzedaż mieszkania', actual: true}] : !sold && w.targetDate ? [{date: w.targetDate, title: 'Planowana sprzedaż', actual: false}] : []),
  ].sort((a,b) => a.date.localeCompare(b.date));
  const images = files.filter(f => ['before','during','after'].includes(f.category) && f.mime.startsWith('image/'));
  const selected = images.filter(f => w.report?.photoIds.includes(f.id));
  const cover = images.find(f => f.id === w.report?.coverId) ?? null;
  const days = sold ? r.days : null, plannedDays = r.plan ? dayDifference(w.purchaseDate, r.plan.targetDate) : null;
  return {t,r,sold,missing,rows,timeline,selected,cover,days,plannedDays: plannedDays !== null && plannedDays >= 0 ? plannedDays : null,profit: t.profit,cost: sold ? t.cost : t.estimatedCost,roi: t.roi,purchaseM2: perM2(w.purchasePrice),saleM2: perM2(sold ? w.salePrice : w.expectedSalePrice),costM2: perM2(sold ? t.cost : t.estimatedCost),renovationM2: perM2(t.byCategory.renovation + t.byCategory.furnishing)};
}
