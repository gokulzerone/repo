// Minimal HTML templating. A tagged template that escapes interpolations by
// default, with `raw()` for composed fragments - enough for a server-rendered
// app and small enough to read in one sitting.

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ESCAPES[c]);
}

class Raw {
  constructor(value) { this.value = value; }
  toString() { return this.value; }
}

export function raw(value) {
  return new Raw(value);
}

function render(value) {
  if (value === null || value === undefined || value === false) return '';
  if (value instanceof Raw) return value.value;
  if (Array.isArray(value)) return value.map(render).join('');
  return escapeHtml(value);
}

export function html(strings, ...values) {
  let out = strings[0];
  for (let i = 0; i < values.length; i += 1) out += render(values[i]) + strings[i + 1];
  return raw(out);
}

/** Conditional class list: cls('card', [isBad, 'card--bad']) */
export function cls(...parts) {
  return parts
    .flatMap((part) => (Array.isArray(part) ? (part[0] ? [part[1]] : []) : [part]))
    .filter(Boolean)
    .join(' ');
}
