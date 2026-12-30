# Streambox

App a schermo intero per un mini PC collegato alla TV, comandata dal telefono. Scritta da zero: niente Kodi, niente Stremio come base.

## Contesto

- **Macchina:** mini PC SOYO, Ryzen 3 4300U, 16 GB RAM, SSD 512 GB, Windows. L'hardware non si tocca (garanzia).
- **Uso:** guardare contenuti sulla TV dal divano.
- **Telefono:** Samsung S23 Ultra (Android).
- **Utente:** Riccardo. Parla in italiano con lui; interfaccia in italiano. Rivede lui il lavoro: spiegagli le scelte in modo diretto.

## Requisito numero uno

**Scrivere sulla TV usando la tastiera del telefono.** Se c'è da scegliere cosa far funzionare prima o meglio, vince questo.

## Regole di lavoro

- **Mai fare push su git senza chiedere prima il permesso.** I commit locali vanno bene.
- Una tappa alla volta. A fine tappa: app avviabile, prova pratica insieme a Riccardo, commit locale, poi si passa alla successiva.
- Non dichiarare funzionante ciò che non hai provato. Se una prova richiede TV o telefono, di' a Riccardo cosa fare e cosa dovrebbe vedere.
- Chiedi prima di cambiare impostazioni di Windows, firewall o avvio automatico, e annota in `SETUP-WINDOWS.md` ogni modifica e come annullarla.
- Non disattivare Windows Update, Defender, firewall o UAC.
- Niente funzioni extra non richieste: le idee nuove vanno in `IDEE.md`.

## Architettura

| Parte | Scelta |
|---|---|
| App | Electron + TypeScript, schermo intero |
| Video e audio | mpv come processo separato, comandato via JSON IPC su named pipe |
| Telecomando | Server HTTP + WebSocket dentro l'app; pagina web sul telefono, APK in seguito |
| Input fuori dall'app | API Windows `SendInput`, testo in modalità Unicode |
| Dati | File JSON locali nella cartella dati utente dell'app |

Se una scelta si rivela sbagliata sul campo, proponi l'alternativa e il motivo prima di cambiarla.

### App
- Tutto si usa con **frecce, OK, Indietro, Home**. Mai obbligatorio il mouse.
- Focus sempre visibile e ricordato quando si torna indietro.
- Testi leggibili da circa 3 metri e margini di sicurezza ai bordi della TV.
- Sicurezza Electron: `contextIsolation` attivo, `nodeIntegration` spento, API minime via preload.

### mpv
- Decodifica hardware attiva; verifica che venga usata davvero.
- Un solo processo riutilizzato, riavviato se cade.
- Se uno stream non parte entro un tempo ragionevole: messaggio chiaro e ritorno alla lista, mai schermo nero.
- Alla chiusura del video il focus torna alla nostra app.
- I comandi del telefono devono funzionare anche quando mpv è in primo piano.

### Telecomando
- Schermate: **tasti** (frecce, OK, Indietro, Home, volume, play/pausa), **tastiera**, **touchpad**.
- **Testo nella nostra app:** quando un campo prende il focus sulla TV, sul telefono compare la casella. Sincronizza il valore intero del campo a ogni modifica, non i singoli tasti: così correttore, incolla e dettatura funzionano.
- **Testo fuori dall'app** (browser, Netflix, Stremio): si scrive nella casella e si preme Invia; il PC lo digita nella finestra attiva. Servono anche Invio, Cancella e Tab.
- La pagina web non può aprire da sola la tastiera del telefono: serve un tocco. Nell'APK si potrà fare.
- La pagina gira in HTTP locale: non contare su funzioni del browser che richiedono HTTPS (es. installazione PWA, lettura appunti).
- Riconnessione automatica quando il telefono si risveglia.

### Sicurezza del telecomando
- Primo collegamento: la TV mostra QR con l'indirizzo e un **codice temporaneo** da inserire sul telefono. Poi token casuale per dispositivo, revocabile da Impostazioni.
- Limita i tentativi sul codice. Senza token valido nessun comando viene accettato, WebSocket compreso; controlla anche l'origine.
- Regola firewall solo per reti **private**. Mai esporre la porta su internet.
- Non salvare e non scrivere nei log il testo digitato: può contenere password. In HTTP viaggia in chiaro sulla rete di casa: segnalarlo nella schermata tastiera.

### Limiti noti di Windows
Il telefono non può scrivere nelle finestre UAC, nella schermata di blocco o nei programmi avviati come amministratore. Va bene così: non aggirarlo e non far girare l'app come amministratore.

## Sezioni

1. **Home:** preferiti, visti di recente, accesso alle altre sezioni
2. **TV:** canali in chiaro da liste m3u/m3u8
3. **Film e serie:** vedi sotto
4. **Sport**
5. **YouTube**
6. **Radio**
7. **Impostazioni:** liste canali, dispositivi abbinati, avvio, informazioni
8. **Giochi:** emulatori con RetroArch, telefono come controller. Giochi e BIOS li mette Riccardo; dopo la consegna del 31/12/2026

### Film e serie
- Client del **protocollo add-on di Stremio** (`/manifest.json`, `/catalog/...`, `/meta/...`, `/stream/...`), con la nostra grafica.
- Cinemeta per catalogo, locandine e trame: dà le schede, non i film.
- Link diretti aperti con mpv. **Niente torrent e niente add-on che danno contenuti pirata.**
- Servizi con DRM (Netflix, Prime e simili): mpv non li riproduce. Si aprono nel browser o nella loro app e si comandano con tastiera e touchpad. Non aggirare il DRM.

## Tappe

### 0. Controllo macchina
Versione di Windows, aggiornamenti, driver grafico, Node, Git, mpv. Riferisci cosa manca prima di installare.

### 1. Telecomando e tastiera
App minima con una schermata di prova e un campo di testo, server, abbinamento, pagina telefono.

**Fatta quando:**
- dal telefono si naviga sulla TV e si scrive in un campo, con accenti, emoji, correttore, incolla e dettatura;
- lo stesso testo arriva in una finestra del browser;
- il touchpad muove il mouse e fa clic;
- un telefono non abbinato non può comandare nulla;
- dopo il blocco dello schermo il telefono si ricollega da solo.

### 2. TV
Importazione lista m3u/m3u8, elenco canali con loghi, ricerca, preferiti, riproduzione, canale su/giù.

**Fatta quando:** dal divano si sceglie un canale, si cambia, si torna alla lista; un canale rotto dà un messaggio e non blocca l'app.

### 3. Home e uso da divano
Home con preferiti e recenti; avvio automatico con Windows, niente sospensione durante la visione, niente notifiche sopra il video.

**Fatta quando:** si accende il SOYO e si guarda un canale usando solo il telefono.

**Qui la versione 1 è finita e si mette in salotto.** Il resto si aggiunge mentre la si usa già.

### Dopo la versione 1
Radio (stesso motore) → YouTube → Film e serie → Sport → APK.

## Da chiedere a Riccardo quando serve

- Quale lista m3u/m3u8 usare per i canali (tappa 2). Non inventare indirizzi.
- Accesso automatico a Windows: comodo, ma chiunque accenda la box entra nell'account (tappa 3).
- In Film e serie: file suoi, abbonamenti o entrambi, e quali.
- Cosa mettere in Sport.
- Stile grafico: proponi due o tre direzioni prima di rifinire la Home.

## Da dove iniziare

Fai la tappa 0, riferisci, poi proponi il piano breve della tappa 1 e parti dopo l'ok.
