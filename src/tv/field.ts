// Campo di testo attivo, sincronizzato con il telefono.
import { MAX_TEXT, type Applied, type FieldSet } from '../shared/protocol.ts';
import { tv } from './ui.ts';

let fieldElement: HTMLInputElement | null = null;
// Parte dall'ora: dopo un ricaricamento della pagina non si riusano numeri vecchi.
let session = Date.now();
let applying: Applied | undefined;

/** maxLength vale -1 se il campo non ha limite. */
const limit = (el: HTMLInputElement) => (el.maxLength >= 0 ? el.maxLength : MAX_TEXT);

function reportField(): void {
  const el = document.activeElement instanceof HTMLInputElement ? document.activeElement : null;
  if (el !== fieldElement) {
    fieldElement = el;
    session++;
  }
  tv.reportField(el && {
    session,
    label: el.labels?.[0]?.textContent ?? '',
    value: el.value,
    maxLength: limit(el),
  }, applying);
}

document.addEventListener('focusin', reportField);
// Rimandato: se il focus passa a un altro campo si riferisce solo quello nuovo.
document.addEventListener('focusout', () => setTimeout(() => {
  if (fieldElement && document.activeElement !== fieldElement) reportField();
}));
document.addEventListener('input', reportField);
// Un campo svuotato dal programma, per esempio dopo la conferma.
document.addEventListener('reset', () => setTimeout(reportField));

tv.onFieldSet((msg: FieldSet) => {
  if (!fieldElement || msg.session !== session) return;
  applying = { conn: msg.conn, seq: msg.seq };
  // Taglio al limite del campo senza lasciare mezza emoji in fondo.
  const value = msg.value.slice(0, limit(fieldElement)).replace(/[\uD800-\uDBFF]$/, '');
  if (value !== fieldElement.value) {
    fieldElement.value = value;
    fieldElement.scrollLeft = fieldElement.scrollWidth;
    // Come se si scrivesse sulla TV: così anche la ricerca reagisce.
    fieldElement.dispatchEvent(new InputEvent('input', { bubbles: true }));
  } else {
    reportField();
  }
  applying = undefined;
});
