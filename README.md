# CueTap — marker per riprese (web app / PWA per iPhone)

Segna i momenti importanti mentre giri: l'app tiene il timecode allineato alla camera e poi esporta i marker per il montaggio.

## Come si usa
1. **Nuova sessione** → si apre il pannello Timecode.
2. **Sincronizza** con la camera (modalità *Camera*): scrivi un TC qualche secondo avanti rispetto al display della camera e tocca *Sincronizza ADESSO* nell'istante in cui la camera lo raggiunge. Con ±1 f / ±1 s correggi la deriva.
   - *Ora del giorno*: la camera ha il TC sull'orario → nessuna sincronizzazione necessaria.
   - *Rec Run*: il TC avanza solo mentre la clip è in registrazione in CueTap.
   - **📷 Scansiona timecode dalla camera** (consigliato): inquadra con l'iPhone il display della camera mentre il TC scorre, tenendolo dentro il riquadro arancione. L'app legge il TC più volte al secondo, registra l'istante esatto di cattura di ogni fotogramma e intersecando le letture stima l'offset con precisione inferiore al fotogramma; le letture sbagliate vengono scartate. Quando compare "✓ Pronto" premi *Applica*.
     - Riaprilo durante la ripresa: mostra **Camera − app** (verde = sotto mezzo fotogramma) senza cambiare nulla finché non applichi.
     - La prima apertura richiede internet (scarica il motore OCR, alcuni MB); poi resta in cache per l'uso offline. Aprilo una volta prima di andare sul set.
     - Pensato per i display/OSD delle camere (font normali). I display a 7 segmenti di alcuni box TC possono essere letti peggio.
     - **Calibrazione latenza** (una volta per telefono+camera): la fotocamera dell'iPhone e il display della camera hanno un piccolo ritardo costante. Fai un ciak davanti alla camera e tocca un marker nello stesso istante; in Resolve guarda di quanti fotogrammi il marker è spostato rispetto al ciak e imposta quel valore in *Compensazione latenza* nello scanner.
   - **🎙 Ciack automatico**: nella schermata Registra tocca *🎙 Ciack* (ON = fucsia). Quando il microfono sente il colpo del ciack viene aggiunto un marker **Ciack** sull'istante del colpo (rilevamento al millisecondo, poi convertito in timecode). Il pulsante *⋯* apre livello microfono, sensibilità (Bassa/Media/Alta) e compensazione. Voce e musica vengono ignorate; colpi secchi forti (porte, oggetti che cadono) possono dare falsi positivi: si cancellano con Annulla. Funziona solo con l'app in primo piano; se torni da un'altra app e il pulsante mostra ⏸, toccalo per riattivare.
   - **⛶ Slate**: il pulsante in alto apre il timecode a tutto schermo, da mostrare alla troupe o da inquadrare con la camera (in orizzontale è più grande). *⚡ Flash + marker* fa lampeggiare lo schermo di bianco per un fotogramma e crea il marker "Slate flash" su quel fotogramma: un punto di sync visivo nel girato.
3. **Registra**: premi ⏺ quando parte la camera, tocca i pulsanti colorati per i marker, ⏹ quando ti fermi. Il timecode viene preso nel momento in cui tocchi il pulsante. Nella nota di un marker, *🎤 Detta la nota* trascrive la voce (in alternativa c'è il microfono della tastiera iOS).
4. **Timeline**: ogni clip finisce nella timeline attiva (es. "Primo tempo", "Intervista").
5. **Esporta**:
   - **DaVinci Resolve** → `.edl` · in Resolve: tasto destro sulla timeline › *Timelines › Import › Timeline Markers from EDL*
   - **Final Cut Pro** → `.fcpxml` (progetto con i marker; il colore finisce nella nota)
   - **Premiere Pro** → `.xml` (sequenza con i marker)
   - **Avid Media Composer** → `.txt` · finestra Marker › tasto destro › *Import Markers*
   - **CSV**, **TSV**, **Sottotitoli SRT**, **Markdown**, **Capitoli YouTube**, **Backup JSON** (reimportabile da Impostazioni)

**Posizione dei marker** nell'export:
- *Clip in sequenza*: clip una dopo l'altra senza spazi da Start TC (01:00:00:00).
- *Relativo all'inizio*: il primo evento cade su Start TC.
- *TC camera*: timecode originale.

## File
`index.html` (UI e stile), `app.js` (logica), `tc.js` (motore timecode SMPTE, anche drop-frame), `export.js` (formati), `scanner.js` (scansione TC via fotocamera + OCR Tesseract.js 5.1.1), `clap.js` (rilevamento ciack dal microfono), `sw.js` + `manifest.webmanifest` (offline / installazione), `icon-*.png`.

## Provarla in locale
```
python3 -m http.server 5178
```
poi apri http://localhost:5178

## Su iPhone
Serve un indirizzo **HTTPS** (es. Netlify Drop, GitHub Pages, Cloudflare Pages): carica l'intera cartella, apri l'URL in Safari → Condividi → **Aggiungi alla schermata Home**. Da lì funziona offline, a tutto schermo, e Safari non cancella i dati.
I dati restano solo sul telefono: fai un backup dopo le riprese importanti.
