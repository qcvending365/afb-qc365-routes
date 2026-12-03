// Small shared UI helpers.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

export const STATUS_LABELS = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  needs_manual_entry: 'Needs Manual Entry',
  needs_review: 'Needs Review'
};
const STATUS_CLASS = { pending: 'draft', confirmed: 'done', needs_manual_entry: 'warn', needs_review: 'issue' };

export function statusBadge(u) {
  const label = u.statusLabel || STATUS_LABELS[u.status] || 'Not sent';
  return `<span class="badge ${STATUS_CLASS[u.status] || 'open'}"><span class="visually-hidden">Sync status: </span>${esc(label)}</span>`;
}

export function whenText(iso, locale) {
  if (!iso) return '';
  const d = new Date(iso);
  const today = new Date();
  const sameDay = d.toDateString() === today.toDateString();
  const time = d.toLocaleTimeString(locale || undefined, { hour: 'numeric', minute: '2-digit' });
  return sameDay ? `${time} today` : `${d.toLocaleDateString(locale || undefined, { month: 'short', day: 'numeric' })}, ${time}`;
}
