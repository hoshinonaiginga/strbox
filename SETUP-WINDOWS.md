# Modifiche a Windows

Ogni modifica fatta al SOYO va annotata qui, con il modo per annullarla.

## Applicate

Nessuna.

## Da decidere insieme

### Firewall: permettere al telefono di raggiungere Streambox

Senza questa regola il telefono non apre la pagina. Vale solo per Electron, solo per la porta 8787, solo su reti **private** e solo per dispositivi della rete di casa.

Conviene crearla **prima** del primo `npm start`. Da PowerShell come amministratore, nella cartella del progetto e dopo `npm install`:

```powershell
New-NetFirewallRule -DisplayName "Streambox telecomando" -Direction Inbound -Action Allow `
  -Program "$PWD\node_modules\electron\dist\electron.exe" `
  -Protocol TCP -LocalPort 8787 -Profile Private -RemoteAddress LocalSubnet
```

Per annullarla:

```powershell
Remove-NetFirewallRule -DisplayName "Streambox telecomando"
```

- Il programma di Electron si scarica al primo utilizzo. Se il file indicato non c'è ancora, esegui `npx electron --version`.
- Se Windows mostra comunque la richiesta «Consenti l'accesso», spunta solo **Reti private** e conferma. Non chiuderla con Annulla: Windows può creare una regola di blocco che vince su quella sopra.
- La rete del SOYO deve risultare privata. Si controlla con `Get-NetConnectionProfile`; se è pubblica ne parliamo prima di cambiarla.

### Indirizzo fisso (sul router, non su Windows)

Se il router cambia l'indirizzo del SOYO, il telefono va abbinato di nuovo. Si evita riservando l'indirizzo al SOYO nelle impostazioni del router.
