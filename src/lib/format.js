// Presentation helpers. Currency is INR because that is the operating
// currency in the product spec; everything funnels through here so a
// future locale switch is a one-file change.

export function rupees(amount, { decimals = 0 } = {}) {
  const n = Number(amount) || 0;
  const sign = n < 0 ? '-' : '';
  const fixed = Math.abs(n).toFixed(decimals);
  const [whole, frac] = fixed.split('.');
  // Indian grouping: last 3 digits, then pairs.
  const head = whole.slice(0, -3);
  const tail = whole.slice(-3);
  const grouped = head ? `${head.replace(/\B(?=(\d{2})+(?!\d))/g, ',')},${tail}` : tail;
  return `${sign}₹${grouped}${frac ? `.${frac}` : ''}`;
}

/** Compact Indian notation: ₹2.84L, ₹1.2Cr - how restaurant heads read numbers. */
export function rupeesShort(amount) {
  const n = Number(amount) || 0;
  const abs = Math.abs(n);
  const sign = n < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}₹${(abs / 1e7).toFixed(2)}Cr`;
  if (abs >= 1e5) return `${sign}₹${(abs / 1e5).toFixed(2)}L`;
  if (abs >= 1e3) return `${sign}₹${(abs / 1e3).toFixed(1)}K`;
  return rupees(n);
}

export function pct(value, { decimals = 1, sign = false } = {}) {
  const n = Number(value) || 0;
  const prefix = sign && n > 0 ? '+' : '';
  return `${prefix}${n.toFixed(decimals)}%`;
}

export function qty(value, unit) {
  const n = Number(value) || 0;
  const rounded = Math.abs(n) >= 100 ? n.toFixed(0) : n.toFixed(1).replace(/\.0$/, '');
  return unit ? `${rounded} ${unit}` : rounded;
}

/** Percentage change from -> to, guarding against divide-by-zero. */
export function change(from, to) {
  if (!from) return to ? 100 : 0;
  return ((to - from) / Math.abs(from)) * 100;
}

export function titleCase(value) {
  return String(value)
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export function round(value, decimals = 2) {
  const f = 10 ** decimals;
  return Math.round((Number(value) || 0) * f) / f;
}

export function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}
