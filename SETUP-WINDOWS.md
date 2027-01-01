# Modifiche a Windows

Ogni modifica fatta al SOYO va annotata qui, con il modo per annullarla.

I comandi segnati con (admin) vanno dati in PowerShell aperto come amministratore.

## Applicate il 29/12/2026

### Programmi installati

| Programma | Versione | Per toglierlo |
|---|---|---|
| Git | 2.56.1.2 | `winget uninstall --id Git.Git` |
| Node.js LTS | 26.15.1 | `winget uninstall --id OpenJS.NodeJS.LTS` |
| mpv (riproduce i video) | 0.42.0 | `winget uninstall --id mpv-player.mpv` |
| Librerie Microsoft Visual C++ x64 | 14.52.37029.0 | `winget uninstall --id Microsoft.VCRedist.2015+.x64` |

mpv è il pacchetto ufficiale del progetto, installato solo per questo utente; la sua cartella è stata aggiunta al PATH. Non è stato impostato come programma predefinito per nessun file. Le librerie Visual C++ servono anche ad altri programmi: toglierle può romperli.

### Wi-Fi di casa segnato come rete privata

La rete `TP-Link_1382` era **pubblica**. Serve privata perché la regola del firewall vale solo lì. Il SOYO può risultare visibile agli altri dispositivi di casa.

Per annullare (admin):

```powershell
Set-NetConnectionProfile -InterfaceAlias "Wi-Fi" -NetworkCategory Public
```

### Regola del firewall «Streambox telecomando»

Permette al telefono di raggiungere l'app. Vale solo per l'Electron di questa cartella, porta TCP 8787, reti private, dispositivi della rete di casa. Se la cartella si sposta, la regola va rifatta.

Per annullare (admin):

```powershell
Remove-NetFirewallRule -DisplayName "Streambox telecomando"
```

### Streambox si apre da solo

All'ingresso in Windows con l'utente `tvgen` parte Streambox, da una voce chiamata «Streambox» nell'avvio automatico di questo utente, senza permessi di amministratore. Se la cartella si sposta, la voce va rifatta. Attivato il 29/12/2026; il 30/12, dopo il riavvio, è partito da solo.

Si accende e si spegne anche da Streambox: Impostazioni → Windows → «Apri Streambox all'accensione». È la stessa voce.

Per sospenderla da Windows: Impostazioni → App → Avvio, spegni la voce di Streambox. Può comparire come «Electron».

Per toglierla del tutto:

```powershell
Remove-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run" -Name Streambox
```

Il 30/12/2026 alle 17:30 la voce non c'era più, senza che si sappia il motivo. Rimessa lo stesso giorno, identica.

## Applicate il 30/12/2026

### EasyProxy si apre da solo

All'ingresso in Windows con l'utente `tvgen` parte anche EasyProxy, ridotto a icona, da una voce «EasyProxy» nello stesso avvio automatico, senza permessi di amministratore. All'inizio si avviava da `C:\Users\tvgen\Downloads\EasyProxy-windows-amd64`; poi Riccardo ha spostato la cartella fuori da Downloads (nuovo percorso da annotare). La voce deve indicare il percorso nuovo: a ogni spostamento va rifatta.

Per sospenderla da Windows: Impostazioni → App → Avvio. Per toglierla del tutto:

```powershell
Remove-ItemProperty "HKCU:\Software\Microsoft\Windows\CurrentVersion\Run" -Name EasyProxy
```

## Annotate l'1/1/2027

### Si entra in Windows senza password

Fatto da Riccardo. Chiunque accenda il SOYO entra nel suo account Microsoft. Windows conserva la password in un'area protetta del PC, che un amministratore può leggere.

I grandi aggiornamenti di Windows possono azzerarlo: in quel caso si rifà così, con una tastiera collegata al SOYO.

1. Impostazioni → Account → Opzioni di accesso. Sotto «Impostazioni aggiuntive» spegni la voce che consente solo Windows Hello per gli account Microsoft.
2. Premi Windows+R, scrivi `netplwiz`, Invio.
3. Scegli l'utente `tvgen` e togli la spunta dalla voce che richiede nome utente e password per usare il computer. Se la spunta non c'è, riavvia e riprova.
4. Applica, poi scrivi due volte la password dell'account Microsoft (non il PIN).
5. Riavvia: si deve arrivare a Streambox senza toccare nulla.

Per annullare: `netplwiz`, rimetti la spunta, e riaccendi la voce del punto 1.

### Avvisi del firewall spenti sulle reti private

Fatto da Riccardo. A ogni riavvio wireproxy si apre da una nuova cartella temporanea: per Windows è ogni volta un programma nuovo, e l'avviso del firewall tornava sempre. È spento solo l'avviso, e solo sulle reti private: il firewall resta acceso e le regole, compresa «Streambox telecomando», valgono come prima.

Da ricordare: sulla rete di casa un programma nuovo che aspetta collegamenti da altri dispositivi viene bloccato senza dirlo. Se qualcosa non si raggiunge, telefono compreso, si controllano a mano le regole del firewall.

Per annullare (admin):

```powershell
Set-NetFirewallProfile -Profile Private -NotifyOnListen True
```

## Quando il SOYO cambia casa

Servono una tastiera e un mouse, solo la prima volta.

1. Collega TV e corrente, accendi. Se compare Streambox, chiudilo da Impostazioni → Windows → Chiudi Streambox (due volte OK).
2. In Windows: Impostazioni → Rete e Internet → Wi-Fi, scegli la rete e scrivi la password. Con il cavo di rete questo passo non serve.
3. Apri le proprietà di quella rete e scegli **Rete privata**. Windows parte da «pubblica», e lì il telefono non riesce a collegarsi.
4. Impostazioni → Sistema → Audio: come uscita scegli la TV.
5. Riavvia. Dopo un minuto senza telefoni collegati la TV mostra da sola il codice: abbina il telefono. Va rifatto anche per quelli già abbinati, perché cambia l'indirizzo.
6. Riserva l'indirizzo del SOYO nelle impostazioni del router, se si può: così non va abbinato di nuovo.

Il telefono deve stare sul Wi-Fi di casa, non sui dati mobili né su una rete per ospiti.

## Da sapere

### Sospensione, schermo e notifiche

Nessuna modifica: collegato alla corrente il SOYO non si sospende e non spegne lo schermo. Mentre si guarda un canale Streambox chiede comunque a Windows di restare sveglio. Con il video a schermo intero Windows trattiene da solo le notifiche.

### Dove stanno i dati di Streambox

Canali, preferiti, telefoni abbinati, fonti, film a metà e impostazioni sono in `C:\Users\tvgen\AppData\Roaming\streambox`. Nella sottocartella `firefox` c'è il profilo del browser di Streambox: contiene gli accessi fatti, e cancellarla li toglie tutti. La sottocartella `browser`, il profilo di Edge usato fino alla 1.0, non serve più. L'app Claude tiene una copia separata di `AppData`: se Streambox viene aperto da Claude usa quella, che è ferma al 29/12/2026. Va quindi aperto da Windows: parte da solo, oppure `npm start` da una normale finestra di PowerShell in questa cartella.

### Electron estratto a mano

Alla prima installazione mancavano le librerie Visual C++ e l'installatore di Electron non riusciva a estrarre il programma. L'ho estratto io dall'archivio ufficiale, dopo averne controllato l'impronta. Il 30/12 `npm install --ignore-scripts` ha aggiunto un pacchetto senza toccarlo; una `npm install` completa non è ancora stata provata.

### Firefox di Streambox (dalla 1.1)

`npm run firefox` lo scarica dal sito di Mozilla nella cartella `firefox` di Streambox. Non è un'installazione: niente voce tra i programmi, niente collegamenti, il browser predefinito resta quello di prima. Per toglierlo si cancella la cartella. La prima volta che si apre mostra le condizioni d'uso di Firefox, da leggere e accettare col touchpad.

### RetroArch e giochi (dalla 1.2)

`npm run giochi` scarica RetroArch e gli emulatori dal sito ufficiale nella cartella `retroarch` di Streambox, e prepara la cartella `giochi`. Non è un'installazione e non cambia nulla in Windows: niente voce tra i programmi, niente regole nel firewall. Per toglierlo si cancella `retroarch`. Prima di cancellare `giochi` attenzione: dentro ci sono anche i salvataggi.

### Aggiornamenti

Windows 11 26H2 si è installato la notte del 29/12/2026. Ricontrollati la mattina dopo: rete privata, regola del firewall, avvio di Streambox, decodifica video con la scheda grafica. Il tasto di accensione spegne il PC.

### Indirizzo del SOYO

Ora è `192.168.1.103`, assegnato dal router. Se cambia, il telefono va abbinato di nuovo. Si evita riservandolo nelle impostazioni del router.
