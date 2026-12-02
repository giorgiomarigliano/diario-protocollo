# Audit automatico di v2.html

> **Due controlli diversi, non confonderli.** `audit.py` controlla **come l'app rende i dati**
> (crawl, testi anomali, overflow, campi letti e mai trovati). `invarianti.js` controlla **i dati
> stessi**, cioe' se rispettano le regole con cui dovrebbero essere stati scritti. Il secondo e'
> nato il 02/12/2026 perche' il primo non poteva accorgersi di un archivio sbagliato: se il dato e'
> coerente con se stesso, la pagina lo disegna senza un errore. Vedi `## Invarianti dei dati` in fondo.

Un comando, esito pass/fail (exit 0 = OK, 1 = fallito):

    python3 tools/audit/audit.py --backup-dir ../diario-protocollo-backups   # completo (~3 min per viewport)
    python3 tools/audit/audit.py --quick    # Oggi ogni 7 giorni (controllo rapido, piu' falsi positivi sulla baseline)
    python3 tools/audit/audit.py --en       # aggiunge il giro in inglese
    python3 tools/audit/audit.py --src X    # audit di un altro file (es. versione precedente)

Requisiti: Python 3 + playwright (Chromium), Node + npm (acorn si installa da solo in `tools/audit/node_modules`).

## Cosa controlla
1. **Crawl** a 1440 e 390 px: ogni giorno di Oggi (Giorno e Settimana) e click su tutti i controlli di Andamento, Clinica, Gestione (esclusi quelli che scrivono/esportano). Gate: 0 testi anomali (`undefined`, `NaN`, `[object`, `Infinity`, `null`), 0 overflow orizzontale, 0 errori JS.
2. **Letture "mai presenti"**: v2.html viene strumentato (acorn) e ogni lettura `oggetto.campo` registra se il campo manca. Un campo letto sempre e mai trovato e' quasi sempre un nome sbagliato (cosi' furono trovati `inj` e `workout` dello Scrubber). Gate: nessun campo nuovo rispetto a `baseline.json`.
3. **Coerenza**: `dayAdherence` == `AN_dayAdh` per ogni giorno del ciclo; `adherence()` == somma dei giorni.

## Dati
Dal 14/10/2026 il proxy richiede il login, quindi l'audit non scarica piu' i dati da solo: li prende dall'ultimo snapshot del repo **privato** dei backup con `--backup-dir <cartella del repo>` e li copia in `.snap/` (**ignorata da git: sono dati di salute, non vanno mai committati**). `--offline` riusa gli snapshot gia' presenti. L'audit usa solo GET e simula il proxy in locale: non scrive mai sui dati. La copia di prova gira con l'accesso in modalita' permissiva (`AUTH_REQUIRED = false` solo nella copia in `.build/`); il login si prova a parte con `tools/auth/test_auth.py`.

Coerenza allenamenti: dal 24/10/2026 `adherence()` usa lo standard di 5 sedute a settimana (`woCycleStats`), quindi si confronta con quello e non con la somma del piano giornaliero.

## Baseline
`baseline.json` = campi che legittimamente non hanno mai un valore oggi (dati assenti nel ciclo corrente). Se l'audit segnala un campo nuovo: prima verificare nel codice se e' un errore; solo se e' legittimo, `--update-baseline` su codice noto per buono e commit del file.

**La baseline dipende anche dai dati.** Con `--backup-dir` (snapshot) il giro vede giorni diversi da quelli della fetch dal vivo: il 17/11 `bilat` ed `est` sono comparsi come nuovi solo per questo. Sono letture legittimamente a zero (`bilat` e' vero solo per IGF-1 DES, `est` solo nei giorni con voci alimentari stimate), verificate nel codice e nella stessa identica forma anche sulla versione precedente di `v2.html`: stanno in baseline. Prima di aggiungere un campo nuovo, rifare il giro sul codice precedente (`--src <v2.html di HEAD> --offline`): se il campo compare anche li', non e' una regressione.

**Un campo esce dalla baseline solo se il suo punto di lettura viene raggiunto SEMPRE.** La segnalazione e' per punto di lettura (`campo@riga`): basta un giro in cui quel punto vede solo oggetti senza quel campo e il campo torna a comparire. `passi` e `ref` sono cosi': dipendono da quali giorni e quali alimenti finiscono sotto il cursore, quindi restano in baseline. Il modo giusto di toglierne uno davvero e' aggiungere lo stato che lo esercita a `KNOWN_STATES` (vedi sotto), non `--update-baseline` dopo un giro fortunato.

## Stati noti (`KNOWN_STATES`)

Dopo il crawl l'audit forza alcune viste che il giro automatico non raggiunge (chip fuori schermo, pannelli chiusi) e le controlla come le altre: oggi Workout > «Per slot» e Gestione > Alimenti > Libreria con la coda aperta. **Se uno stato non si raggiunge, l'audit fallisce**: e' il modo per accorgersi che un chip o una sotto-vista hanno cambiato nome. I selettori usano gli attributi (`data-an-tab`, `data-gst-tab`), quindi valgono anche in inglese.

## Limiti (non verificabile qui)
Non copre Safari/iPhone reale, i flussi che scrivono dati (salva, importa, esporta Excel/PDF), ne' la correttezza clinica dei valori: controlla coerenza interna e assenza di rotture visibili.

## Test automatici (GitHub Actions) e dati finti
A ogni push su `main` il workflow `.github/workflows/test.yml` esegue test statici, test di regressione e questo audit (desktop, iPhone, inglese) su **dati finti**:

    python3 tools/audit/audit.py --data-dir tests/fixtures --today 2026-11-12 --baseline tools/audit/baseline.fake.json --en

- `tests/fixtures/*.json` si rigenerano con `python3 tools/audit/make_fixture.py` a partire dalla sola STRUTTURA degli snapshot reali in `.snap/`: testi liberi sostituiti da segnaposto, misure/esami/DEXA/carichi/nutrienti sostituiti da numeri casuali, stati (iniezioni, integratori, scale 1-10) estratti a caso. Lo script termina con errore se un testo reale sopravvive.
- Restano reali solo struttura e configurazione gia' pubbliche nel codice: nomi dei campi, date (giorni con dati, sedute, foto), stato e date dei vial, pausa.
- `--today` ferma l'orologio del browser: il test non dipende dal giorno in cui gira. Dopo aver rigenerato i dati finti: aggiornare `--today` nel workflow e `baseline.fake.json` (`--update-baseline` con gli stessi parametri).
- L'audit sui dati reali (`--backup-dir`) resta il controllo da fare in locale prima di pubblicare: i dati finti non coprono i casi particolari dei dati veri.
- `clin_data` (storico esami, dal 13/11/2026 nei dati e non piu' nel codice): nei dati finti l'impalcatura resta vera (nomi degli esami, unita', range, date, esito), mentre valori, nome del laboratorio, etichette dei pannelli e note sono sostituiti. Se lo snapshot locale e' anteriore al 13/11, `clin_data` manca e la Clinica appare vuota con l'avviso: rigenerare lo snapshot da un backup piu' recente.

---

## Invarianti dei dati (`invarianti.js`)

    node tools/audit/invarianti.js                          # ultimo snapshot nel repo dei backup
    node tools/audit/invarianti.js --backup-dir <percorso>
    node tools/audit/invarianti.js --v1 <file> --v2 <file>  # due snapshot indicati a mano

Exit 0 se tutte le invarianti reggono, 1 se almeno una e' violata, 2 in caso di errore di lettura.
**Legge soltanto**, non scrive mai, e non ha bisogno di credenziali: lavora sugli snapshot del repo
privato dei backup, gli stessi che usa `audit.py`.

| | Invariante | Difetto che intercetta |
|---|---|---|
| I1 | `muscle_volume_summary` = Σ(kg × reps) per tag, **volume pieno a ciascun tag** | Regola del volume corretta in KB il 17/11/2026 ma dati vecchi mai ricalcolati (trovato il 02/12, 448.203 kg mancanti) |
| I2 | Un esercizio ha sempre **lo stesso** tag muscolare in tutto l'archivio | Tag troncati (`shoulders` invece di `shoulders, traps`) in 48 sedute |
| I3 | Nessun esercizio senza tag | Volume che non entra nel riepilogo senza che nulla lo segnali |
| I4 | Tag solo fra gli 11 muscoli noti | Refuso che crea un bucket fantasma |
| I5 | Una sola seduta per data, array ordinato | Seduta doppia che sdoppia i volumi |
| I6 | `motra_log` e' un oggetto JSON con `exercises` e `title` | Scritto come testo il 21–22/11: card esercizi vuota, nessun errore visibile |
| I7 | Ogni `sl_*_kg` ha anche `_reps` e `_sets` | Errore ricorrente negli import (01/08 e altri) |
| I8 | Giorno con `motra_log` ↔ seduta in `history_sessions` | `history_sessions` dimenticato dopo l'import (24/07, 25/07, 01/08) |
| I9 | `history_sentinels[data]` coincide con i campi `sl_*` del giorno | Le due copie che divergono in silenzio |

**Ogni riga di questa tabella e' un difetto gia' successo almeno una volta.** Quando ne capita uno
nuovo, la domanda da farsi non e' solo come correggere il dato, ma **quale invariante lo avrebbe
preso** — e se non c'e', si aggiunge qui.

**⚠️ Non va messo nella CI di GitHub.** Il workflow gira su **dati finti** (`tests/fixtures`, generati da
`make_fixture.py`) perche' i dati veri non entrano nel repo pubblico: quei dati sono casuali, quindi le
invarianti li' falliscono per costruzione (provato il 02/12: 4 violazioni su 9, tutte legittime).
La rete automatica sui dati veri e' un'altra: **il controllo serale delle 21:38** esegue le stesse nove
verifiche in SQL ogni giorno (punto 9 del suo prompt, aggiunto il 02/12/2026) e avvisa su Telegram se
qualcosa non torna. Questo script e' la versione da riga di comando, per il controllo prima di pubblicare.

**Quando lanciarlo:** prima di ogni pubblicazione insieme agli altri test, e dopo ogni correzione di
dati fatta a mano via SQL. Una violazione non si risolve allentando il controllo: si corregge il dato
e si verifica **quanti altri dati sono stati scritti con la stessa regola sbagliata** — e' proprio il
passaggio che il 17/11 non e' stato fatto.
