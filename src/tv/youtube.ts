// Ricerca su YouTube. I video si vedono nel sito, aperto sopra questa schermata.
import { $, currentScreen, open, tv } from './ui.ts';

const input = $<HTMLInputElement>('youtube-testo');
const message = $('youtube-messaggio');
const HINT = 'Frecce e OK scelgono il video, Indietro torna ai risultati, Home chiude.';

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

tv.onYouTubeClosed((error) => {
  if (!error) return;
  // Un video può essere stato aperto anche dalla scheda di un film.
  (currentScreen() === 'link' ? $('link-messaggio') : message).textContent = error;
});
tv.onSiteClosed((error) => {
  if (error) $(currentScreen() === 'link' ? 'link-messaggio' : currentScreen() === 'scheda' ? 'scheda-nota' : 'titoli-nota').textContent = error;
});
