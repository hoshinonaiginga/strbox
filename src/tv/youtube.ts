// Ricerca su YouTube. I video si vedono nel sito, aperto nel browser.
import { $, currentScreen, open, tv, type ScreenId } from './ui.ts';

const input = $<HTMLInputElement>('youtube-testo');
const message = $('youtube-messaggio');
const HINT = 'Oppure scegli il video sul telefono, nell\'app di YouTube: Condividi, poi Streambox.';

export function openYouTube(): void {
  message.textContent = HINT;
  open('youtube');
  input.focus();
}

$<HTMLFormElement>('youtube-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text) return;
  message.textContent = HINT;
  tv.searchYouTube(text);
});

const PLACES: Partial<Record<ScreenId, string>> = { link: 'link-messaggio', scheda: 'scheda-nota', titoli: 'titoli-nota', youtube: 'youtube-messaggio' };
tv.onSiteClosed((error) => {
  const place = PLACES[currentScreen()];
  if (error && place) $(place).textContent = error;
});
