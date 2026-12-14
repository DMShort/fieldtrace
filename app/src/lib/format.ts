const dateFmt = new Intl.DateTimeFormat('en-AU', { day: '2-digit', month: '2-digit', year: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat('en-AU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });

export const fmtDate = (d: string | null | undefined) => (d ? dateFmt.format(new Date(d.length === 10 ? `${d}T00:00:00` : d)) : '—');
export const fmtDateTime = (d: string | null | undefined) => (d ? dateTimeFmt.format(new Date(d)) : '—');
export const today = () => new Date().toLocaleDateString('en-CA'); // YYYY-MM-DD local

export function daysUntil(d: string | null | undefined) {
  if (!d) return null;
  const a = new Date(`${today()}T00:00:00`).getTime();
  const b = new Date(`${d.slice(0, 10)}T00:00:00`).getTime();
  return Math.round((b - a) / 86_400_000);
}

export type ExpiryState = 'current' | 'expiring' | 'expired' | 'none';
export function expiryState(d: string | null | undefined, warnDays = 60): ExpiryState {
  const n = daysUntil(d);
  if (n === null) return 'none';
  if (n < 0) return 'expired';
  if (n <= warnDays) return 'expiring';
  return 'current';
}

export function expiryText(d: string | null | undefined) {
  const n = daysUntil(d);
  if (n === null) return 'No expiry';
  if (n < 0) return `Expired ${fmtDate(d)} (${-n} d ago)`;
  if (n === 0) return 'Expires today';
  return `Expires ${fmtDate(d)} (${n} d)`;
}

export const addMonths = (d: string, months: number) => {
  const x = new Date(`${d}T00:00:00`);
  x.setMonth(x.getMonth() + months);
  return x.toLocaleDateString('en-CA');
};
