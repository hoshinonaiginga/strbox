# Streambox

App a schermo intero per il mini PC della TV, comandata dal telefono. Requisiti, regole e tappe sono in [CLAUDE.md](CLAUDE.md).

**Stato:** tappa 1 (telecomando e tastiera) scritta, da provare sul SOYO con la TV e l'S23.

## Avvio sul SOYO

Servono Git e Node 22.18 o successivo. Prima del primo avvio leggi [SETUP-WINDOWS.md](SETUP-WINDOWS.md): c'è la parte del firewall.

```powershell
npm install
npm start
```

La TV mostra QR e codice. L'app usa la porta 8787; per cambiarla si imposta la variabile `STREAMBOX_PORT`.

## Prova pratica della tappa 1

| # | Cosa fare | Cosa si deve vedere |
|---|---|---|
| 1 | Inquadra il QR e scrivi il codice | «Collegato come Telefono Android», la TV passa alla schermata di prova |
| 2 | Muoviti con le frecce, premi OK | Il riquadro giallo si sposta; «Hai premuto: …» |
| 3 | Vai sul campo di prova, tocca la casella e scrivi con accenti, emoji, correttore, incolla e dettatura | Lo stesso testo sulla TV mentre scrivi |
| 4 | «Apri il browser», clic nella ricerca con il touchpad, scrivi e premi Invia | Il testo compare nel browser |
| 5 | Scheda Tastiera: Invio, Cancella, Tab | Agiscono nel browser |
| 6 | Premi Home | Torna davanti Streambox |
| 7 | Blocca il telefono un paio di minuti, poi sbloccalo | Si ricollega da solo in pochi secondi |
| 8 | Telefoni → Rimuovi | Il telefono torna alla richiesta del codice e non comanda più nulla |

## Sviluppo

- `npm run typecheck` controlla i tipi, `npm test` esegue i test veloci.
- `npm run test:e2e` prova l'app vera con un telefono simulato; richiede Playwright, che non è tra le dipendenze.

| Cartella | Contenuto |
|---|---|
| `src/main` | Finestra, server del telecomando, abbinamento, tastiera e mouse di Windows |
| `src/tv` | Schermate sulla TV |
| `src/phone` | Pagina del telefono |
| `src/shared` | Messaggi scambiati tra le parti |
