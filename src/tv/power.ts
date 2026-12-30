// Schermata "Spegni": una domanda, perché dalla Home basta un OK di troppo.
import { $, nav, onShow, show, tv } from './ui.ts';

const text = $('spegni-testo');

$('spegni').addEventListener('click', () => show('spegnimento'));
$('spegni-no').addEventListener('click', () => nav('back'));
$('spegni-si').addEventListener('click', () => {
  text.textContent = 'Si sta spegnendo…';
  void tv.powerOff().then((ok) => {
    if (!ok) text.textContent = 'Non si è spento. Premi una volta il tasto sulla scatoletta.';
  });
});

onShow((screen) => {
  if (screen !== 'spegnimento') return;
  text.textContent = 'Per riaccendere premi il tasto sulla scatoletta.';
  $('spegni-si').focus();
});
