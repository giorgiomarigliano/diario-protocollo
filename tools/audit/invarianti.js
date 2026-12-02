#!/usr/bin/env node
/**
 * Invarianti dei dati del diario — controllo automatico.
 *
 * Nasce il 02/12/2026 dopo un difetto rimasto invisibile due settimane: il 17/11 la regola del
 * volume per muscolo era stata corretta in KB («volume pieno a ciascun tag», non diviso fra i tag),
 * ma i dati gia' scritti con la regola vecchia non erano stati ricalcolati. Nessun test se ne e'
 * accorto perche' nessun test guardava i dati: l'audit controlla il rendering, i test controllano
 * le funzioni. Questo script controlla i DATI, e riconosce proprio i difetti che in questo progetto
 * si sono gia' presentati almeno una volta.
 *
 * Uso:
 *   node tools/audit/invarianti.js                        # ultimo snapshot in ../diario-protocollo-backups
 *   node tools/audit/invarianti.js --backup-dir <percorso>
 *   node tools/audit/invarianti.js --v1 <file.json> --v2 <file.json>
 *
 * Esce con codice 1 se almeno un'invariante e' violata: va messo in CI e nel controllo quotidiano.
 * NON scrive nulla: legge soltanto.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const arg = (nome, def) => {
  const i = process.argv.indexOf(nome);
  return i >= 0 && process.argv[i + 1] ? process.argv[i + 1] : def;
};

const CICLO_START = '2026-07-20';          // p2_day_0
const MUSCOLI = ['shoulders', 'lats', 'chest', 'triceps', 'quads', 'glutes',
                 'traps', 'biceps', 'hamstrings', 'calves', 'lowerBack'];

/* ---------- lettura ---------- */

function ultimoSnapshot(dir) {
  const base = path.join(dir, 'snapshots');
  if (!fs.existsSync(base)) throw new Error('cartella snapshots non trovata in ' + dir);
  const giorni = fs.readdirSync(base).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort();
  for (let i = giorni.length - 1; i >= 0; i--) {
    const f = fs.readdirSync(path.join(base, giorni[i])).sort();
    const v1 = f.filter(x => x.startsWith('diario_v1_')).pop();
    const v2 = f.filter(x => x.startsWith('proto_v2_')).pop();
    if (v1 && v2) return { giorno: giorni[i], v1: path.join(base, giorni[i], v1), v2: path.join(base, giorni[i], v2) };
  }
  throw new Error('nessuno snapshot completo trovato');
}

function leggi(file) {
  const j = JSON.parse(fs.readFileSync(file, 'utf8'));
  const riga = Array.isArray(j) ? j[0] : j;
  if (!riga || !riga.data) throw new Error('snapshot senza campo data: ' + file);
  return riga.data;
}

/* ---------- esito ---------- */

const esiti = [];
const ok = (id, titolo, nota) => esiti.push({ id, titolo, stato: 'ok', nota: nota || '' });
const ko = (id, titolo, nota) => esiti.push({ id, titolo, stato: 'KO', nota });

const volEsercizio = e => (e.sets || []).reduce((t, s) => t + (Number(s.kg) || 0) * (Number(s.reps) || 0), 0);
const tagList = e => String(e.muscle || '').split(',').map(x => x.trim()).filter(Boolean);
const round1 = n => Math.round(n * 10) / 10;

/* ---------- invarianti ---------- */

function controlla(v1, v2) {
  const sess = Array.isArray(v1.history_sessions) ? v1.history_sessions : [];
  const esercizi = sess.flatMap(s => (s.exercises || []).map(e => ({ data: s.date, e })));

  /* I1 — muscle_volume_summary coincide con la somma ricalcolata dalle sedute.
     E' il difetto del 02/12/2026: regola corretta in KB, dati non ricalcolati. */
  (() => {
    const atteso = {};
    for (const { e } of esercizi) {
      const v = volEsercizio(e);
      for (const m of tagList(e)) atteso[m] = (atteso[m] || 0) + v;   // volume PIENO a ciascun tag
    }
    const scritto = {};
    for (const x of (v1.muscle_volume_summary || [])) scritto[x.muscle] = Number(x.volume_kg);
    const diff = [];
    for (const m of new Set([...Object.keys(atteso), ...Object.keys(scritto)])) {
      const a = round1(atteso[m] || 0), s = round1(scritto[m] || 0);
      if (Math.abs(a - s) > 0.5) diff.push(`${m}: scritto ${s}, atteso ${a} (${s - a > 0 ? '+' : ''}${round1(s - a)})`);
    }
    diff.length
      ? ko('I1', 'Volumi per muscolo = somma ricalcolata dalle sedute', diff.join(' · '))
      : ok('I1', 'Volumi per muscolo = somma ricalcolata dalle sedute',
           `${Object.keys(scritto).length} bucket, totale ${round1(Object.values(scritto).reduce((a, b) => a + b, 0))} kg`);
  })();

  /* I2 — un esercizio ha sempre lo stesso tag muscolare in tutto l'archivio.
     Difetto reale: tag troncati (shoulders invece di shoulders, traps) in 48 sedute. */
  (() => {
    const per = {};
    for (const { e } of esercizi) (per[e.name] = per[e.name] || new Set()).add(String(e.muscle || ''));
    const amb = Object.entries(per).filter(([, v]) => v.size > 1);
    amb.length
      ? ko('I2', 'Un solo tag muscolare per esercizio',
           amb.map(([n, v]) => `${n}: ${[...v].join(' | ')}`).join(' · '))
      : ok('I2', 'Un solo tag muscolare per esercizio', `${Object.keys(per).length} esercizi distinti`);
  })();

  /* I3 — nessun esercizio senza tag: il suo volume non entrerebbe nel riepilogo. */
  (() => {
    const senza = esercizi.filter(({ e }) => tagList(e).length === 0);
    senza.length
      ? ko('I3', 'Nessun esercizio senza tag muscolare',
           [...new Set(senza.map(({ data, e }) => `${data} ${e.name}`))].slice(0, 10).join(' · '))
      : ok('I3', 'Nessun esercizio senza tag muscolare', `${esercizi.length} esercizi`);
  })();

  /* I4 — tag solo fra i muscoli noti: un refuso creerebbe un bucket fantasma. */
  (() => {
    const ignoti = [...new Set(esercizi.flatMap(({ e }) => tagList(e)))].filter(m => !MUSCOLI.includes(m));
    ignoti.length
      ? ko('I4', 'Tag muscolari solo fra gli 11 noti', ignoti.join(', '))
      : ok('I4', 'Tag muscolari solo fra gli 11 noti');
  })();

  /* I5 — una sola seduta per data, in ordine crescente: due sedute sdoppierebbero i volumi. */
  (() => {
    const date = sess.map(s => s.date);
    const dup = date.filter((d, i) => date.indexOf(d) !== i);
    const ordinate = date.every((d, i) => i === 0 || d >= date[i - 1]);
    const p = [];
    if (dup.length) p.push('date doppie: ' + [...new Set(dup)].join(', '));
    if (!ordinate) p.push('array non ordinato per data');
    p.length ? ko('I5', 'Sedute uniche per data e ordinate', p.join(' · '))
             : ok('I5', 'Sedute uniche per data e ordinate', `${sess.length} sedute, ${date[0]} → ${date[date.length - 1]}`);
  })();

  /* I6 — motra_log e' un oggetto JSON con exercises.
     Difetto reale del 21–22/11: scritto come testo, card vuota senza errori. */
  (() => {
    const rotti = [];
    for (const [k, g] of Object.entries(v2)) {
      if (!/^p2_day_\d+$/.test(k) || !g || !g.motra_log) continue;
      try {
        const o = JSON.parse(g.motra_log);
        if (!o || typeof o !== 'object' || !Array.isArray(o.exercises) || !o.exercises.length) rotti.push(k + ' (senza exercises)');
        else if (!o.title) rotti.push(k + ' (senza title)');
      } catch (_) { rotti.push(k + ' (non e\' JSON)'); }
    }
    rotti.length ? ko('I6', 'motra_log sempre JSON con exercises e title', rotti.join(', '))
                 : ok('I6', 'motra_log sempre JSON con exercises e title');
  })();

  /* I7 — ogni sentinella ha tutti e tre i campi kg/reps/sets.
     Difetto ricorrente: scritto solo il kg (01/08/2026 e altri). */
  (() => {
    const monchi = [];
    for (const [k, g] of Object.entries(v2)) {
      if (!/^p2_day_\d+$/.test(k) || !g) continue;
      for (const campo of Object.keys(g)) {
        const m = campo.match(/^sl_(.+)_kg$/);
        if (!m || g[campo] === '' || g[campo] == null) continue;
        for (const suff of ['reps', 'sets']) {
          const c = `sl_${m[1]}_${suff}`;
          if (g[c] === '' || g[c] == null) monchi.push(`${k}.${c}`);
        }
      }
    }
    monchi.length ? ko('I7', 'Sentinelle complete (kg, reps, sets)', monchi.join(', '))
                  : ok('I7', 'Sentinelle complete (kg, reps, sets)');
  })();

  /* I8 — a ogni seduta in archivio corrisponde un giorno con motra_log, e viceversa.
     Difetto ricorrente: motra_log scritto e history_sessions dimenticato (24/07, 25/07, 01/08). */
  (() => {
    const iso = n => { const d = new Date(CICLO_START + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const conLog = new Set();
    for (const [k, g] of Object.entries(v2)) {
      const m = k.match(/^p2_day_(\d+)$/);
      if (m && g && g.motra_log) conLog.add(iso(Number(m[1])));
    }
    const inArchivio = new Set(sess.map(s => s.date).filter(d => d >= CICLO_START));
    const soloLog = [...conLog].filter(d => !inArchivio.has(d));
    const soloArch = [...inArchivio].filter(d => !conLog.has(d));
    const p = [];
    if (soloLog.length) p.push('motra_log senza seduta in archivio: ' + soloLog.join(', '));
    if (soloArch.length) p.push('seduta in archivio senza motra_log: ' + soloArch.join(', '));
    p.length ? ko('I8', 'Giorno con motra_log ↔ seduta in archivio', p.join(' · '))
             : ok('I8', 'Giorno con motra_log ↔ seduta in archivio', `${conLog.size} giorni dal ${CICLO_START}`);
  })();

  /* I9 — history_sentinels[data] coincide con i campi sl_* del giorno corrispondente.
     PERIMETRO: solo le date che hanno un p2_day_N, cioe' dal 20/07/2026 in poi. Prima di quella data
     i giorni stanno in day_N dell'archivio (warm-up) e non in p2_day_N: confrontarli darebbe 237
     divergenze inesistenti (verificato il 02/12/2026). Non "aggiustare" questo controllo estendendolo
     al warm-up: il confronto li' non ha senso perche' le due fonti non si corrispondono. */
  (() => {
    const iso = n => { const d = new Date(CICLO_START + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const hs = v1.history_sentinels || {};
    const diff = [];
    for (const [k, g] of Object.entries(v2)) {
      const m = k.match(/^p2_day_(\d+)$/);
      if (!m || !g) continue;
      const data = iso(Number(m[1]));
      const delGiorno = {};
      for (const c of Object.keys(g)) if (/^sl_.+_(kg|reps|sets)$/.test(c) && g[c] !== '' && g[c] != null) delGiorno[c] = String(g[c]);
      const inArch = hs[data] || {};
      if (!Object.keys(delGiorno).length && !Object.keys(inArch).length) continue;
      for (const c of new Set([...Object.keys(delGiorno), ...Object.keys(inArch)])) {
        if (String(inArch[c] ?? '') !== String(delGiorno[c] ?? '')) diff.push(`${data}.${c} (giorno ${delGiorno[c] ?? '—'}, archivio ${inArch[c] ?? '—'})`);
      }
    }
    diff.length ? ko('I9', 'history_sentinels coerente con i campi sl_* del giorno', diff.slice(0, 12).join(' · ') + (diff.length > 12 ? ` … e altri ${diff.length - 12}` : ''))
                : ok('I9', 'history_sentinels coerente con i campi sl_* del giorno');
  })();
}

/* ---------- esecuzione ---------- */

try {
  let f1 = arg('--v1'), f2 = arg('--v2'), origine;
  if (!f1 || !f2) {
    const s = ultimoSnapshot(arg('--backup-dir', path.join(__dirname, '..', '..', '..', 'diario-protocollo-backups')));
    f1 = s.v1; f2 = s.v2; origine = 'snapshot del ' + s.giorno;
  } else origine = 'file indicati a mano';

  console.log('Invarianti dei dati · origine: %s\n', origine);
  controlla(leggi(f1), leggi(f2));

  let falliti = 0;
  for (const e of esiti) {
    console.log('  %s  %s  %s', e.stato === 'ok' ? 'ok' : 'KO', e.id.padEnd(3), e.titolo);
    if (e.nota) console.log('           %s', e.nota);
    if (e.stato !== 'ok') falliti++;
  }
  console.log('\n%d invarianti controllate · %d violate', esiti.length, falliti);
  if (falliti) {
    console.log('\nUna violazione non si risolve riscrivendo questo controllo: si corregge il dato,');
    console.log('e si verifica se altri dati sono stati scritti con la stessa regola sbagliata.');
  }
  process.exit(falliti ? 1 : 0);
} catch (err) {
  console.error('Errore:', err.message);
  process.exit(2);
}
