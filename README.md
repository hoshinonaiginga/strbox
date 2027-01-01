# Streambox

App a schermo intero per il mini PC della TV, comandata dal telefono. Requisiti, regole e tappe sono in [CLAUDE.md](CLAUDE.md).

**Stato:** la 1.0 è sul SOYO dal 30/12/2026. La 1.1, con Firefox al posto di Edge e YouTube scelto dal telefono, è installata lì dallo stesso giorno e si avvia, ma è provata solo sul PC di sviluppo: sul SOYO vanno fatte le prove 7, 8, 12, 13, 14 e da 19 a 22. Della 1.0 sono stati provati lì TV, radio, YouTube, partite, apertura di DAZN, telecomando dal telefono, app sull'S23, spegnimento e ripartenza. La 1.2, con i Giochi, è sul SOYO dallo stesso giorno: lì nove console su dieci fanno partire un gioco libero a velocità piena, i tasti arrivano e la chiusura è pulita. La PlayStation 2 aspetta il BIOS di Riccardo e non è mai stata provata; con il telefono in mano vanno fatte le prove da 23 a 27. La 1.3, con lo stile Carosello su TV e telefono, è installata lì dallo stesso giorno: si avvia e dà al telefono la pagina nuova, ma il resto è provato solo sul PC di sviluppo e vanno fatte le prove da 28 a 31. La 1.3.1 aggiunge le categorie e le fonti in comune tra Sport e Film e serie: è installata lì dallo stesso giorno, si avvia, ha convertito le fonti salvate e dà al telefono la pagina nuova; il resto è provato solo sul PC di sviluppo e vanno fatte le prove 32 e 33. Dalla 1.4 alla 1.6.1 (guida TV, telecomando per il browser, Diagnosi, Assistenza) sono lì dal 31/12/2026, e le prove da 42 a 46 sono passate. Dalla 1.7 alla 1.8.1 (altri stili, finestra privata, uso da divano, guida sopra il video, Sport per sport, tutte le console) è provata solo fuori dal SOYO, con le prove automatiche: vanno fatte le prove da 47 a 59. L'accesso a Windows senza password è attivo (vedi SETUP-WINDOWS.md). Restano le altre prove della tabella qui sotto e la pagina su iPhone.

## Avvio sul SOYO

Servono Node 22.18 o successivo e mpv (`winget install --id mpv-player.mpv`), cercato nel PATH o in `STREAMBOX_MPV`. Prima del primo avvio leggi [SETUP-WINDOWS.md](SETUP-WINDOWS.md): c'è la parte del firewall.

```powershell
npm install
npm run firefox
npm run giochi
npm start
```

`npm run firefox` scarica Firefox nella cartella `firefox` di Streambox, senza installarlo in Windows. Se manca, i siti si aprono nel browser normale del PC, da usare col touchpad. `npm run giochi` fa lo stesso con RetroArch ed emulatori: serve solo per la sezione Giochi.

La TV mostra QR e codice. L'app usa la porta 8787; per cambiarla si imposta la variabile `STREAMBOX_PORT`.

## Stili

Impostazioni → Stile cambia aspetto subito, senza perdere niente, e il telefono prende gli stessi colori.

| Stile | Com'è la Home |
|---|---|
| Carosello | Quello di partenza: menu a sinistra, file di canali e film |
| Primo piano | Il nome di ciò che è scelto è enorme, e lo sfondo prende il colore del canale |
| Vetrina | Dietro a tutto l'immagine del film scelto, o il logo del canale |
| Mosaico | Le sezioni sono riquadri colorati, con dentro canali, locandine e la prossima partita |
| Scaffale | Scuro e ordinato: tre file con i nomi sotto |
| Televideo | Le pagine del Televideo, con i canali in elenco |

I colori stanno in `src/tv/tv.css` e `src/phone/phone.css`, la disposizione della Home in `src/tv/home.ts`.

## Liste dei canali

`node strumenti/canali.mjs italia` (o `mondo`) scarica due raccolte pubbliche, Free-TV e iptv-org, scarta canali a pagamento e ripetitori non ufficiali, prova ogni canale con mpv da questo PC e scrive quelli che si aprono in `canali/Italia.m3u` e `canali/Mondo.m3u`. Va lanciato dal SOYO, perché molti canali rispondono solo dall'Italia; richiede qualche minuto. Gli indirizzi cambiano nel tempo: quando troppi canali smettono di funzionare si rilancia, e Streambox legge la lista nuova al riavvio o con «Aggiorna». I preferiti restano.

Se un canale in onda si interrompe, Streambox lo riapre da solo. Se cade di nuovo entro un minuto lo dice e torna all'elenco.

Alcuni canali si aprono solo se il programma si presenta in un certo modo. Le liste lo scrivono con `#EXTVLCOPT:http-…`, con `#EXTHTTP:{…}` o dopo l'indirizzo (`|Referer=…&Origin=…`): Streambox manda tutte queste intestazioni, senza bisogno di un proxy.

### Guida TV

Sotto ogni canale c'è il programma in onda, e TV → Guida mostra adesso e dopo per tutti: su e giù scorrono i canali, sinistra e destra l'ora, OK apre il canale.

Mentre si guarda, le frecce aprono in basso la stessa guida senza toccare il canale in onda: su e giù scorrono i canali, sinistra e destra le ore. Si cambia canale solo con OK; Indietro la chiude, e dopo otto secondi senza toccare niente si chiude da sola. Vale anche per la radio.

Con OK, a guida chiusa, compare in basso una fascia con il programma in onda, a che punto è e quello dopo. La stessa fascia si vede all'inizio di ogni canale e, nei film, quando ci si sposta, si mette in pausa o si cambia lingua.

Il palinsesto viene da due raccolte pubbliche, iptv-epg.org e, per i canali che mancano, epgshare01.online: si riscarica ogni sei ore e ne resta una copia (`palinsesto.json` nella cartella dati) per quando internet manca. Vale per le liste in cui c'è Rai 1 e si abbina per nome: chi non si riconosce con certezza, come quasi tutte le TV locali, resta senza.

## Radio

`node strumenti/radio.mjs` prende dal catalogo pubblico radio-browser.info le radio italiane più ascoltate e alcune dal mondo, le prova con mpv e scrive `canali/Radio.m3u`. Sulla TV si aggiunge da Radio → Aggiungi una lista.

## Film e serie

Senza chiave TMDB il catalogo è Cinemeta, in inglese. Con la chiave, gratuita per uso personale (themoviedb.org → Impostazioni → API), catalogo e trame sono in italiano e ogni scheda dice su quali servizi si vede il titolo in Italia. La chiave si incolla dal telefono in Film e serie → Fonti e resta in `impostazioni.json`, nella cartella dati.

- I link diretti li danno gli add-on di Stremio, aggiunti dalla stessa casella. L'indirizzo può contenere chiavi personali, quindi resta in `fonti.json` e non compare sulla TV né nel registro. I torrent vengono scartati, e la TV dice quanti erano.
- Sotto Film e Serie ci sono le categorie (Azione, Commedia…), con nomi uguali per tutte le fonti: valgono sia per sfogliare sia per cercare. Le dichiarano TMDB e gli add-on; se una fonte non ne ha, la riga non compare.
- Finito un episodio parte quello dopo, con lo stesso tipo di link, dopo 8 secondi. Dopo quattro di fila serve un OK.
- I film lasciati a metà sono in Continua a guardare e, i tre più recenti, sulla Home.

## Abbonamenti

Netflix, Prime Video, RaiPlay, DAZN e gli altri si scelgono in Impostazioni → Abbonamenti. Si aprono in Firefox a schermo intero, con un profilo solo di Streambox (`firefox` nella cartella dati): l'accesso si fa una volta. Frecce e OK spostano una cornice tra le scelte della pagina, Indietro torna alla pagina prima, Home chiude tutto. Mentre si guarda, sinistra, destra e OK vanno al video; su e giù fanno comparire i comandi del sito. Dove la cornice non arriva c'è il touchpad.

Netflix, Prime Video, RaiPlay e Apple TV si aprono già sul titolo cercato; gli altri sulla pagina iniziale.

## Il browser

È una copia di Firefox ESR solo di Streambox, con uBlock Origin contro la pubblicità. YouTube cambia spesso per aggirare questi blocchi: se torna qualche annuncio, di solito uBlock si aggiorna da solo in pochi giorni. Netflix e DAZN su Firefox arrivano a 1080p.

- La cornice la disegna un nostro componente (`src/firefox`), che `npm run build` impacchetta in `dist/streambox.xpi` e Streambox mette nel profilo. Si parla con Streambox dentro il PC, su una porta a caso che accetta solo chi conosce la parola segreta di quell'avvio.
- Clic e tasti sono veri, dati da Windows, così i siti li accettano.
- Ogni tre giorni, a TV ferma, Streambox controlla se c'è un Firefox più nuovo; prima di usarlo verifica la firma di Mozilla.
- «Browser» nel menu apre la stessa copia in una finestra normale, senza cornice: ci si muove col touchpad. Gli accessi sono in comune. Home la chiude.

Con il browser aperto, sul telefono compare la scheda **Browser**: Ricarica (F5), Schermo intero (F, o F11 se non c'è un video), pagina avanti e indietro, zoom, pagina su e giù, Chiudi. Le altre schede restano al loro posto.

### Finestra privata

Un collegamento condiviso dal telefono si può aprire in una finestra privata di Firefox: chiusa quella, cronologia, cookie e accessi spariscono, e nel registro c'è scritto solo «un sito». La scelta non si vede finché non la si sblocca: sul telefono, sette tocchi di fila sulla scritta in alto «Collegato come…». Da lì in poi, a ogni collegamento condiviso, il telefono chiede se aprirlo sulla TV o in una finestra privata. Altri sette tocchi la nascondono di nuovo.

- Vale solo per quel telefono, e resta sbloccata anche dopo averlo riavviato. È nascosta, non protetta: chi conosce i sette tocchi la trova.
- Serve l'app Android, perché i collegamenti si condividono da lì. uBlock e telecomando funzionano come al solito; gli accessi fatti di solito, lì non ci sono.
- Non nasconde niente al sito, al router o a chi fornisce internet. Un file scaricato resta sul PC.

## Sport

Le partite dei prossimi 14 giorni arrivano da TheSportsDB, con la sua chiave pubblica, divise per sport.

| Sport | Che cosa c'è |
|---|---|
| Calcio | Serie A, B e C, Coppa Italia, Champions ed Europa League |
| Basket | Serie A, Eurolega |
| Hockey | NHL, la settimana in corso |
| Pallavolo | SuperLega, Serie A1 femminile |
| Rugby | Sei Nazioni, United Rugby Championship |
| Motori | Formula 1, MotoGP |

Gli sport si vedono sempre tutti; quelli senza niente in programma restano in secondo piano. Il tennis e l'NBA non ci sono: la raccolta gratuita non ne dà il calendario intero. Si aggiorna ogni sei ore e resta su disco. Con la stella si seguono le squadre, che vanno in un gruppo in cima.

«Dove si vede» è una tabella scritta a mano in `src/main/fixtures.ts` per la stagione 2026-27: va ricontrollata ogni estate. La tua fonte (lista m3u, add-on o sito) si aggiunge da Impostazioni → Fonti → Sport, e da allora in alto in Sport compaiono Canali o Cataloghi.

Una fonte può stare sia in Sport sia in Film e serie: in Impostazioni → Fonti, tra quelle dell'altra sezione, compare con «Usa anche qui». Allora si divide per tipo, film e serie da una parte e il resto dall'altra; se per una sezione non c'è nulla di adatto, lì si vede tutto. Rimuovi la toglie solo dalla sezione in cui si è. Le liste m3u restano solo in Sport.

## Giochi

Dal NES alla PlayStation 2, con il telefono come controller. I giochi si copiano in `giochi`, ognuno nella cartella della sua console, e compaiono da soli. Le console si vedono tutte anche senza giochi: ognuna dice in quale cartella vanno, che file riconosce e se manca il BIOS. Streambox non li scarica e non li cerca: giochi e BIOS li mette Riccardo, dai suoi.

| Console | Tipi di file | BIOS |
|---|---|---|
| NES, Super Nintendo, Mega Drive, Game Boy (anche Color), Game Boy Advance, Nintendo 64 | quelli soliti, anche dentro uno .zip | non serve |
| PlayStation | .chd, .cue con i suoi .bin, .pbp, .iso | consigliato, in `giochi/BIOS` |
| Dreamcast | .chd, .gdi, .cdi, .cue | consigliato, in `giochi/BIOS/dc` |
| PSP | .iso, .cso, .chd, .pbp | non serve |
| PlayStation 2 | .iso, .chd, .cso | **obbligatorio**, in `giochi/BIOS/pcsx2/bios` |

- Aperto un gioco, sul telefono compare da solo il controller di quella console. Nell'app Android si mette in orizzontale e lo schermo resta acceso; nel browser basta girare il telefono. «Altri tasti» porta al volume e a Home, «Esci» chiude dopo una conferma.
- Le levette sul telefono hanno otto direzioni e nessuna mezza misura: vanno bene per camminare, meno per mirare o guidare di fino. Un controller Bluetooth abbinato a Windows funziona insieme al telefono.
- PlayStation 2: il processore del SOYO è al limite. Accanto a ogni gioco c'è «Leggero», che riduce i calcoli e la precisione per guadagnare velocità. In qualche gioco può dare difetti grafici; i titoli più pesanti andranno a scatti comunque.
- I salvataggi fatti dentro il gioco stanno in `giochi/Salvataggi`, divisi per console e sottocartelle come i giochi. Chiudendo un gioco senza aver salvato si perde la partita, come spegnendo la console.
- Le impostazioni di RetroArch le riscrive Streambox a ogni avvio (`src/main/retroarch.ts`). Le sue porte di rete restano chiuse: i tasti passano solo dal telecomando abbinato. `npm run giochi` rilanciato aggiorna gli emulatori senza toccare giochi e salvataggi.

## Liste e rete

Streambox rifà da solo le liste create dagli strumenti: dopo tre giorni se la TV è ferma, dopo dieci anche mentre si guarda, più piano. Se le nuove sono molto più corte tiene le vecchie. Quando manca la rete o internet la TV lo dice, con cosa fare.

## Se qualcosa non va

**Impostazioni → Diagnosi** controlla internet, telefono, video, browser, giochi, liste, guida, disco e i canali che non si sono aperti negli ultimi sette giorni, e scrive in italiano cosa non va. Accanto c'è un QR con lo stesso riassunto e gli ultimi errori: chi guarda la TV fa una foto allo schermo e la manda, chi aiuta inquadra il QR nella foto e legge il testo. Se nessun telefono si può collegare perché manca la rete, lo stesso QR compare da solo nella schermata Telefoni.

**Registro**, dalla stessa schermata, elenca errori e avvenimenti. È anche un file, `registro/registro.txt` nella cartella di Streambox: al massimo circa 4 MB, poi il più vecchio si cancella. Se la volta prima Streambox si era chiuso di colpo, lo scrive all'avvio dopo.

- Non ci finiscono mai testi digitati, codici, chiavi e indirizzi. Ci sono i nomi dei canali aperti; dei film solo «Film».
- Non esce niente dal PC da solo.
- Un errore imprevisto del programma ora si scrive lì, invece di aprire una finestra che dal divano non si può chiudere.
- Prove: `test/e2e-diagnosi.mjs`.

### Dal telefono: Assistenza

Il tasto **Assistenza**, in alto a destra sul telefono, serve a capire e sistemare senza attaccare una tastiera al PC.

- **Comandi di Windows:** Start, Esegui (Win+R), Cerca (Win+S), Desktop, File, Impostazioni, Altra finestra (Alt+Tab), Chiudi finestra (Alt+F4), Copia, Incolla, Seleziona tutto. «Apri Claude» lo avvia col suo collegamento `claude://`, anche se è chiuso. Dopo Esegui e Cerca la casella è già pronta: si scrive, Invia, poi Invio. «Torna a Streambox» chiude il giro.
- mpv sta sopra a tutte le finestre, quindi un video aperto si chiude. YouTube e i giochi restano sotto, e finché la finestra di Windows è davanti testo e tasti vanno a lei (`src/main/desktop.ts`).
- **Come sta Streambox:** la stessa Diagnosi della TV, ma si può fare mentre va il video: dice anche fotogrammi al secondo, fotogrammi persi e secondi di scorta. Il testo si manda con WhatsApp o si copia. Lo manda chi tiene il telefono: da solo non parte niente.
- **Ripara:** rifà liste e guida, riavvia Streambox, riavvia il PC. I due riavvii chiedono un secondo tocco.
- **Niente Gestione attività:** Windows la apre come amministratore, e lì il telefono non può né scrivere né cliccare: resterebbe davanti alla TV. Lo stesso vale per tutto ciò che si avvia come amministratore e per le finestre che chiedono il permesso (UAC).
- Dopo «Riavvia il PC», se Windows chiede il PIN serve una tastiera: con l'accesso automatico non lo chiede.
- Un telefono abbinato può aprire ed eseguire quello che può l'utente di Windows, come con una tastiera vera: si abbinano solo telefoni di cui ci si fida, e gli altri si tolgono da Impostazioni → Telefoni.

## Foglio per chi la usa

`foglio/Streambox-istruzioni.pdf`, una pagina A4 da stampare, nasce da `foglio/foglio.html`.

## YouTube

Il modo più comodo è scegliere dal telefono: nell'app di YouTube si tocca Condividi, poi Streambox, e il video parte sulla TV a schermo intero. Funziona anche con i collegamenti di altri siti, da qualunque app. Serve l'app Android; da iPhone si copia il collegamento e lo si incolla nella casella di YouTube sulla TV.

Oppure si cerca dal telefono e si sceglie sulla TV con frecce e OK. Sinistra e destra spostano di 10 secondi. Chi vuole il proprio account entra una volta dal Browser.

A chi guarda senza account YouTube a volte manda solo il primo minuto e poi scrive «Si è verificato un problema. Aggiorna». Capita con qualsiasi browser, anche senza uBlock; nelle prove sul SOYO del 30/12/2026 capitava quasi sempre (13 volte su 14) con la finestra senza bordi usata per gli altri siti, molto meno (4 su 13) con una normale. Per questo YouTube si apre in una finestra normale: sopra l'elenco dei video si vede la barra di Firefox, mentre il video resta a schermo intero. Se si ferma lo stesso, Streambox ricarica da solo la pagina e riprende dallo stesso punto: si vede un'interruzione di qualche secondo, che può ripetersi. Dopo due tentativi a vuoto lascia il messaggio.

## App per il telefono

`android/crea.sh` crea `android/Streambox.apk` (servono Java e due pacchetti dell'SDK Android, spiegati nel file). È la stessa pagina del browser, e in più trova da sola la TV, apre la tastiera quando sulla TV si preme OK su un campo (con le frecce ci si passa e basta), usa i tasti del volume del telefono per il volume della TV, si mette in orizzontale quando fa da controller, apre sulla TV i collegamenti condivisi dalle altre app, dalla versione 5 manda la Diagnosi con WhatsApp o quello che si vuole e dalla 7 vibra anche col telefono in silenzioso (nel browser, e con un'app più vecchia, Android non lo permette). Per aggiornarla serve sempre la stessa `android/chiave.jks`, che non va in git: senza, l'app va tolta e installata da capo.

## Prove pratiche

| # | Cosa fare | Cosa si deve vedere |
|---|---|---|
| 1 | Spegni e riaccendi il SOYO, usando solo il telefono | Streambox si apre da solo e si arriva a un canale |
| 2 | Radio: apri una radio, poi Indietro | Si sente; sotto il nome compare il brano, se la radio lo dice |
| 3 | Impostazioni → Stile → Televideo | Tutto cambia subito, e resta dopo aver chiuso e riaperto |
| 4 | Impostazioni → Fonti → Film e serie: incolla l'indirizzo dell'add-on dal telefono | «Fonte aggiunta», poi OK → Guarda mostra i link |
| 5 | Guarda qualche minuto di un film, Indietro, riaprilo | È in Continua a guardare e riparte da lì |
| 6 | Impostazioni → Fonti → Sport: incolla la tua fonte | In Sport, in alto, compare Canali o Cataloghi |
| 7 | YouTube: scrivi dal telefono, scegli con le frecce, OK, poi Indietro | Il video parte a schermo intero e si torna ai risultati |
| 8 | Apri il Browser, scheda Touchpad: due dita, tocco a due dita, dito fermo e poi mosso | La pagina scorre, si apre il menu del clic destro, si trascina |
| 9 | Tastiera → Nascondi, scrivi e Invia in un campo del browser | Pallini sul telefono, testo giusto sul PC |
| 10 | Telefono: Assistenza, in fondo Cambia nome | Il nome nuovo si vede in Impostazioni → Telefoni |
| 11 | Impostazioni → Fonti → Film e serie: incolla la chiave TMDB | Trame in italiano; sulle schede c'è «Guarda su…» |
| 12 | Impostazioni → Abbonamenti: scegli RaiPlay, poi aprilo da Film e serie | Si apre a schermo intero; le frecce muovono la cornice, Home torna a Streambox |
| 13 | Entra in un servizio scrivendo la password con Nascondi, poi chiudi e riapri | L'accesso è rimasto |
| 14 | Avvia un film su un servizio, poi prova sinistra, destra, OK, su, Indietro | Il video si sposta e va in pausa; su mostra i comandi; Indietro esce |
| 15 | Guarda un episodio fino in fondo | Parte da solo quello dopo |
| 16 | Sport: scegli una partita, segui una squadra | Orari giusti; la squadra compare in «Le tue squadre» |
| 17 | Home → Spegni → Spegni | Il SOYO si spegne entro pochi secondi |
| 18 | Impostazioni → Windows → Chiudi Streambox, due OK | Al primo chiede conferma, al secondo compare il desktop di Windows |
| 19 | Dall'app di YouTube: un video → Condividi → Streambox | Il video parte sulla TV a schermo intero, senza pubblicità |
| 20 | Mentre va, condividine un altro; poi Indietro due volte | Parte il secondo; Indietro torna al primo, poi a Streambox |
| 21 | Condividi un video con Streambox chiuso sul telefono da un po' | L'app si apre, si collega e il video parte |
| 22 | Guarda la TV mentre usi le frecce su un sito | Il puntatore del mouse non si vede; ricompare col touchpad |
| 23 | Copia un gioco in `giochi`, poi aprilo da Giochi | Parte a schermo intero e sul telefono compare il controller |
| 24 | Gioca: croce, tasti, due dita insieme, poi levetta | Il gioco risponde subito e nessun tasto resta incastrato |
| 25 | Salva nel gioco, Esci, Sicuro?, riaprilo | Si torna alla lista; il salvataggio c'è ancora |
| 26 | Durante un gioco blocca e sblocca il telefono | Il personaggio si ferma; il controller torna da solo |
| 27 | Metti BIOS e un gioco PlayStation 2, provalo normale e con Leggero | Parte; con Leggero va più fluido |
| 28 | TV → Scegli preferiti: OK su qualche canale, poi Indietro | Compare la stella; i canali sono sulla Home |
| 29 | Home: gira tra sezioni, canali e locandine | La cornice gialla si vede sempre, da qualunque punto del divano |
| 30 | Apri un film da Film e serie | L'immagine del film riempie lo schermo e il testo si legge |
| 31 | Telefono, scheda Tasti: usa la croce senza guardarla | Le quattro frecce e OK si prendono al primo colpo |
| 32 | Film e serie: su dalle locandine, scegli una categoria, poi cerca un titolo | Solo titoli di quella categoria |
| 33 | Impostazioni → Fonti → Sport: su una fonte dei film premi «Usa anche qui» | Compare in tutte e due le sezioni; Rimuovi la toglie solo da lì |
| 34 | TV → Guida: giù di qualche canale, destra due volte, OK | Titoli e orari giusti; si apre il canale scelto, con quello che c'è adesso; Indietro torna alla stessa ora della guida |
| 35 | Mentre guardi Rai 1 premi OK; poi, in un film, destra e OK | In basso una fascia con il programma di adesso e quello dopo; nel film, a che punto è |
| 36 | Apri Browser: usa Ricarica, Zoom, Pagina giù, Pagina indietro dalla scheda Browser | Fanno quello che dicono; Chiudi torna a Streambox |
| 37 | YouTube: apri un video, premi Schermo intero due volte, poi lascialo andare tre minuti | Si riduce e si ingrandisce; non si ferma |
| 38 | Impostazioni → Diagnosi | Tutto verde, o un motivo comprensibile per ciò che non lo è |
| 39 | Fotografa la Diagnosi da circa due metri, mandati la foto su WhatsApp e inquadra il QR da lì | Compare il riassunto in testo |
| 40 | Apri un canale che non va, poi Diagnosi → Registro | C'è il canale, con il motivo |
| 41 | Spegni il SOYO da Home → Spegni, riaccendilo e apri il Registro su Tutto | «Chiuso», senza l'errore «si è chiuso di colpo» |
| 42 | Telefono: Assistenza → Esegui, scrivi `notepad`, Invia, Invio | Si apre Blocco note; quello che scrivi dopo ci finisce dentro. Chiudi finestra lo chiude |
| 43 | Con YouTube aperto: Assistenza → Cerca, scrivi `claude`, Invia | Il testo va nella ricerca di Windows, non in quella di YouTube. Esc, e il telefono torna ai comandi di YouTube |
| 44 | Chiudi Claude sul SOYO, poi Assistenza → Apri Claude | Claude si apre; Torna a Streambox lo lascia aperto dietro |
| 45 | Mentre va un canale: Assistenza → Controlla, poi Manda | «In onda» dice `d3d11va` e pochi fotogrammi persi; il messaggio arriva |
| 46 | Assistenza → Riavvia Streambox, due tocchi | Si chiude, si riapre davanti a tutto e il telefono si ricollega da solo |
| 47 | Impostazioni → Stile: prova Primo piano, Vetrina, Mosaico e Scaffale, e in ognuno gira la Home con le frecce | Si legge tutto da lontano, si vede sempre dove si è, e il telefono cambia colore |
| 48 | In Vetrina passa piano da un film all'altro, poi in fretta | Lo sfondo cambia con il film e non va a scatti |
| 49 | Telefono: sette tocchi di fila su «Collegato come…», poi da Chrome condividi una pagina con Streambox | Il telefono chiede dove aprirla; «In una finestra privata» la apre sulla TV, e il telecomando funziona |
| 50 | Chiudi, riapri la stessa pagina in privato; poi altri sette tocchi e condividi ancora | La seconda volta il sito non si ricorda di te; alla fine si apre subito, senza domande |
| 51 | TV → su: fermati qualche secondo sulla ricerca, poi premi OK | Da sola la tastiera del telefono non si apre mai; con OK sì |
| 52 | Cerca un canale, OK, poi Indietro | Tornano tutti i canali, e sei su quello trovato; un altro Indietro porta alla Home |
| 53 | Con l'app 7 e il telefono in silenzioso usa i tasti, poi stacca il Wi-Fi del telefono e riprova | A ogni tasto una vibrazione leggera; senza collegamento niente |
| 54 | Impostazioni → Liste → Canali TV: OK una volta su Rimuovi, poi spostati | Chiede «Sicuro?» e spostandoti non toglie niente |
| 55 | Mentre guardi un canale: giù, giù, poi aspetta | In basso compare la guida; il canale non cambia e dopo otto secondi la guida sparisce |
| 56 | Ancora giù, poi OK; poi destra, destra, Indietro | Con OK il canale cambia; destra mostra i programmi dopo; Indietro chiude la guida e il canale resta |
| 57 | Apri Sport e scorri la colonna a sinistra | Calcio, Basket, Hockey, Pallavolo, Rugby, Motori, subito, con le partite accanto |
| 58 | Apri Giochi e scorri le console | Ci sono tutte e dieci; PlayStation 2 dice dove mettere giochi e BIOS |
| 59 | Apri Film e serie | In alto non ci sono più né TV né Fonti |

## Sviluppo

- `npm run typecheck` controlla i tipi, `npm test` esegue i test veloci.
- `test/e2e-giochi.mjs` prova la sezione Giochi con RetroArch vero e giochi liberi; come si lancia è scritto nel file.
- `test/e2e-divano.mjs` prova che un tasto premuto per sbaglio non faccia danni e quando si apre la tastiera del telefono.
- `npm run test:e2e` prova l'app vera con mpv, un telefono simulato e canali, add-on e siti finti creati al momento; richiede Playwright, mpv, ffmpeg e Firefox ESR (`STREAMBOX_BROWSER` dice dov'è), che non sono tra le dipendenze.

| Cartella | Contenuto |
|---|---|
| `src/main` | Finestra, server del telecomando, abbinamento, tastiera e mouse di Windows, liste canali, mpv, add-on, TMDB, avvio di Firefox e RetroArch, partite |
| `src/firefox` | Componente per Firefox: cornice sui siti e su YouTube, comandi del telecomando |
| `retroarch`, `giochi` | Emulatori, e giochi con BIOS e salvataggi: non vanno in git |
| `src/tv` | Schermate sulla TV. Animazioni: solo trasparenza e posizione, niente che giri a schermo fermo |
| `src/phone` | Pagina del telefono |
| `src/shared` | Messaggi scambiati tra le parti |
| `android` | App per il telefono |
| `strumenti` | Preparazione delle liste di canali e radio, scaricamento di Firefox e degli emulatori |
