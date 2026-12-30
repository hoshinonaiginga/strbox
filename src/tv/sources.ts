// Fonti di Film e serie e di Sport: add-on, liste e siti incollati dal telefono.
import type { LibraryInfo, Place, SourceInfo } from '../shared/protocol.ts';
import { $, button, currentScreen, nav, open, tv } from './ui.ts';

const TEXTS: Record<Place, { title: string; hint: string }> = {
  film: { title: 'Fonti di Film e serie', hint: 'Indirizzo di un add-on di Stremio, o chiave di TMDB per le trame in italiano' },
  sport: { title: 'Fonti di Sport', hint: 'Indirizzo di una lista m3u, di un add-on di Stremio o di un sito' },
};
const KINDS = { 'add-on': 'Add-on', sito: 'Sito, si apre nel browser', tmdb: 'Trame e locandine in italiano' };

const form = $<HTMLFormElement>('fonti-form');
const input = $<HTMLInputElement>('fonte');
const message = $('fonti-messaggio');
let place: Place = 'film';
let busy = false;

export function openSources(next: Place): void {
  place = next;
  form.reset();
  message.textContent = '';
  $('fonti-titolo').textContent = TEXTS[place].title;
  $('fonti-guida').textContent = TEXTS[place].hint;
  open('fonti');
  input.focus();
  void Promise.all([tv.getSources(), tv.getLibrary()]).then(([sources, library]) => {
    known = { sources, library };
    draw();
  });
}

let known: { sources: SourceInfo[]; library: LibraryInfo } | null = null;
tv.onSources((sources) => { if (known) { known.sources = sources; draw(); } });
tv.onLibrary((library) => { if (known) { known.library = library; draw(); } });

function draw(): void {
  if (!known) return;
  const focused = (document.activeElement as HTMLElement | null)?.dataset.source;
  const lists = place === 'sport' ? known.library.lists.filter((l) => l.section === 'sport') : [];
  const items = [
    ...known.sources.filter((s) => s.place === place).map((s) => ({
      id: s.id, name: s.name, detail: s.fixed ? 'Trame e locandine in inglese' : `${KINDS[s.kind]} · ${s.host}`, remove: s.fixed ? null : () => tv.removeSource(s.id),
    })),
    ...lists.map((l) => ({ id: l.id, name: l.name, detail: `Lista · ${l.count} canali`, remove: () => tv.removeList(l.id) })),
  ];
  $('fonti-elenco').replaceChildren(...items.map(({ id, name, detail, remove }) => {
    const li = document.createElement('li');
    const text = document.createElement('div');
    const small = document.createElement('small');
    small.textContent = detail;
    text.append(name, small);
    li.append(text);
    if (remove) {
      const b = button('Rimuovi', remove);
      b.dataset.source = id;
      li.append(b);
    }
    return li;
  }));
  if (focused && currentScreen() === 'fonti') (document.querySelector<HTMLElement>(`[data-source="${focused}"]`) ?? input).focus();
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (busy) return;
  busy = true;
  message.textContent = 'Controllo l\'indirizzo…';
  void tv.addSource(input.value, place).then((error) => {
    busy = false;
    message.textContent = error ?? 'Fonte aggiunta.';
    if (error) return;
    form.reset();
    if (currentScreen() === 'fonti') $('fonti-indietro').focus();
  });
});
$('fonti-indietro').addEventListener('click', () => nav('back'));
