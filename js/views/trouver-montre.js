// ============================================================
//  « Où est ma montre ? » : chaud / froid au signal Bluetooth.
//  Le téléphone bipe de plus en plus vite quand on s'approche de la
//  Suunto (voir js/trouver-montre.js pour le pourquoi).
// ============================================================

import { el, fmtDate } from '../lib.js';
import { store } from '../store.js';
import { montreMemorisee, bleDisponible, ouvrirLienOcean } from '../ble.js';
import { OceanSession } from '../ocean-device.js';
import { OCEAN_SERVICE, OCEAN_NOMS } from '../ocean-proto.js';
import { lisser, proximite, niveau, tendance, intervalleBip, estLaMontre } from '../trouver-montre.js';

const CLE_VUE = 'plongee-journal:montre-vue';
const lireVue = () => { try { return JSON.parse(localStorage.getItem(CLE_VUE) || 'null'); } catch { return null; } };
const noterVue = v => { try { localStorage.setItem(CLE_VUE, JSON.stringify(v)); } catch { /* privé */ } };

/**
 * Faire sonner la montre par un détour : une notification du téléphone,
 * que l'appli Suunto relaie à la montre (qui bipe ou vibre selon ses
 * réglages). Une nouvelle toutes les 5 s pendant 2 min, ou jusqu'à l'arrêt.
 */
function sonnerie(etatEl) {
  const LN = () => window.Capacitor?.Plugins?.LocalNotifications;
  let en = false, n = 0, minuteur = null, fin = 0;
  const BASE = 7300;
  const nettoyer = async () => { try { await LN()?.cancel({ notifications: Array.from({ length: 30 }, (_, i) => ({ id: BASE + i })) }); } catch { /* rien */ } };
  const envoyer = async () => {
    if (!en) return;
    if (Date.now() > fin) { arreter(); etatEl.textContent = 'Arrêté au bout de 2 minutes.'; return; }
    await nettoyer();
    n++;
    try {
      await LN().schedule({ notifications: [{ id: BASE + (n % 30), channelId: 'trouver-montre',
        title: '🔔 Je suis là !', body: `Carnet de plongée : on cherche la montre (${n})` }] });
      etatEl.textContent = `Notification n°${n} envoyée — la montre devrait biper ou vibrer. Écoute…`;
    } catch (e) { etatEl.textContent = `✗ ${e.message || e}`; }
    minuteur = setTimeout(envoyer, 5000);
  };
  const arreter = () => { en = false; clearTimeout(minuteur); nettoyer(); };
  return {
    dispo: () => !!LN(),
    actif: () => en,
    arreter,
    async demarrer() {
      const ln = LN();
      const p = await ln.requestPermissions();
      if (p?.display && p.display !== 'granted') throw new Error('Autorise les notifications du carnet (Android te le demande), sinon rien ne part vers la montre.');
      try { await ln.createChannel({ id: 'trouver-montre', name: 'Trouver ma montre', description: 'Fait sonner la montre via l’appli Suunto', importance: 5, visibility: 1, vibration: true }); } catch { /* déjà créé */ }
      en = true; n = 0; fin = Date.now() + 120000;
      envoyer();
    },
  };
}

/**
 * Ce que la montre sait faire, d'après l'appli Suunto 6.15 : des
 * ressources qu'elle réserve aux montres qui les annoncent. On ne fait que
 * DEMANDER si elles existent (GET, comme pendant une synchro) : rien n'est
 * écrit dans la montre.
 */
export const RESSOURCES_A_TESTER = [
  { chemin: '/FindPhone/FindWatch/Control', quoi: 'Faire sonner la montre (« Trouver ma montre » de l’appli Suunto)' },
  { chemin: '/Settings/User/AlarmClock/List', quoi: 'Les réveils, réglables depuis le téléphone' },
  { chemin: '/Settings/WorkDay/AlarmClock/Config', quoi: 'Le réveil des jours de semaine' },
  { chemin: '/Settings/Message/CategorySwitch', quoi: 'Activer / couper les notifications depuis le téléphone' },
  { chemin: '/FindPhone/PhoneState', quoi: '(témoin) Trouver mon téléphone, que la montre sait faire' },
];

async function testerMontre(sortie) {
  const lignes = new Map(RESSOURCES_A_TESTER.map(r => [r.chemin, el('li', { text: `… ${r.quoi}` })]));
  sortie.replaceChildren(el('div.hint', { text: 'Connexion à la montre (garde-la près du téléphone)…' }), el('ul.tm-test', {}, ...lignes.values()));
  let lien = null;
  try {
    lien = await ouvrirLienOcean({ journal: () => {} });
    const session = new OceanSession(lien, { journal: () => {} });
    await session.bonjour();
    for (const r of RESSOURCES_A_TESTER) {
      const li = lignes.get(r.chemin);
      try {
        const h = await session.get(r.chemin);
        await session.liberer(h).catch(() => {});
        li.textContent = `✅ ${r.quoi} : la montre connaît cette fonction`;
        li.className = 'oui';
      } catch (e) {
        const statut = /statut (\d+)/.exec(e.message)?.[1];
        li.textContent = `❌ ${r.quoi} : ${statut === '404' ? 'inconnue de la montre' : e.message}`;
        li.className = 'non';
      }
    }
    sortie.firstChild.textContent = 'Test fini (lecture seule, rien n’a été modifié dans la montre).';
  } catch (e) {
    sortie.firstChild.textContent = `✗ ${e.message || e}`;
  } finally {
    try { await lien?.fermer(); } catch { /* déjà fermée */ }
  }
}

const ilYA = ms => {
  const m = Math.round(ms / 60000);
  if (m < 1) return 'à l’instant';
  if (m < 60) return `il y a ${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `il y a ${h} h`;
  return `il y a ${Math.round(h / 24)} jours`;
};

export async function trouverMontreView() {
  const wrap = el('div.trouver');
  const dispo = bleDisponible();
  const diverId = await store.getActiveDiverId();
  const dives = diverId ? await store.listDives(diverId) : [];
  const connu = montreMemorisee();

  // La dernière plongée enregistrée par la montre : un indice (le sac de ce voyage ?).
  const parMontre = dives.filter(d => d.suunto || (d.suuntoKeys || []).length)
    .sort((a, b) => `${b.date} ${b.heureImmersion || ''}`.localeCompare(`${a.date} ${a.heureImmersion || ''}`))[0];
  const vue = lireVue();

  const emoji = el('div.tm-emoji', { text: '📡' });
  const titre = el('div.tm-titre', { text: 'Prêt à chercher' });
  const detail = el('div.tm-detail', { text: 'Touche « Chercher », puis promène-toi avec le téléphone : il bipe de plus en plus vite quand tu t’approches.' });
  const jauge = el('div.tm-jauge', {}, el('div.tm-rempli'));
  const chiffres = el('div.tm-chiffres');
  const sens = el('div.tm-sens');
  const bChercher = el('button.btn.primary', { type: 'button', text: '📡 Chercher ma montre' });
  const bSon = el('button.btn', { type: 'button' });
  const journal = el('div.hint.tm-journal');
  const etatSonnerie = el('div.hint', { style: { margin: '6px 0 0' } });
  const sonne = sonnerie(etatSonnerie);
  const bSonner = el('button.btn.primary', { type: 'button', text: '🔔 Faire sonner la montre' });
  bSonner.onclick = async () => {
    if (sonne.actif()) { sonne.arreter(); bSonner.textContent = '🔔 Faire sonner la montre'; etatSonnerie.textContent = 'Arrêté.'; return; }
    try { await sonne.demarrer(); bSonner.textContent = '⏹ Arrêter la sonnerie'; } catch (e) { etatSonnerie.textContent = `✗ ${e.message || e}`; }
  };

  let son = true;
  const majSon = () => { bSon.textContent = son ? '🔊 Bips du téléphone : oui' : '🔇 Bips du téléphone : non'; };
  majSon();
  bSon.onclick = () => { son = !son; majSon(); };

  // --- l'état de la recherche ---
  let actif = false, lisse = NaN, derniere = 0, histo = [], mode = '', minuteurs = [], ecoute = null, lien = null, audio = null;
  const ble = () => window.Capacitor?.Plugins?.BluetoothLe;

  const afficher = () => {
    const frais = Date.now() - derniere < 6000;
    const n = frais ? niveau(lisse) : null;
    wrap.dataset.niveau = n?.id || (actif ? 'perdu' : '');
    if (!actif) return;
    if (!n) {
      emoji.textContent = derniere ? '🤷' : '📡';
      titre.textContent = derniere ? 'Plus de signal' : 'Recherche…';
      detail.textContent = derniere
        ? 'Reviens sur tes pas : le signal était là il y a un instant.'
        : 'Pas encore de signal. Fais le tour des pièces : la montre porte à 10–30 m, moins à travers les murs.';
      jauge.firstChild.style.width = '0%';
      chiffres.textContent = mode;
      sens.textContent = '';
      return;
    }
    emoji.textContent = n.emoji;
    titre.textContent = n.texte;
    detail.textContent = n.detail;
    jauge.firstChild.style.width = `${Math.round(proximite(lisse) * 100)}%`;
    chiffres.textContent = `${Math.round(lisse)} dBm · ${mode}`;
    const t = tendance(histo);
    sens.textContent = t === 'rapproche' ? '↑ tu te rapproches' : t === 'eloigne' ? '↓ tu t’éloignes' : t === 'stable' ? '· pareil' : '';
    sens.className = `tm-sens ${t || ''}`;
  };

  const mesure = rssi => {
    if (!Number.isFinite(rssi) || rssi >= 0) return;
    lisse = lisser(Date.now() - derniere > 6000 ? NaN : lisse, rssi);
    derniere = Date.now();
    histo.push({ t: derniere, rssi: lisse });
    histo = histo.filter(p => derniere - p.t < 20000);
    const v = lireVue();
    if (!v || derniere - v.at > 10000) noterVue({ at: derniere, rssi: Math.round(lisse) });
    afficher();
  };

  // --- les bips du téléphone, comme un détecteur de métaux ---
  const bip = () => {
    if (!audio) return;
    const p = proximite(lisse);
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 650 + p * 900;
    g.gain.setValueAtTime(0.0001, audio.currentTime);
    g.gain.exponentialRampToValueAtTime(0.4, audio.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + 0.07);
    o.connect(g).connect(audio.destination);
    o.start(); o.stop(audio.currentTime + 0.08);
    if (p > 0.8) navigator.vibrate?.(25);
  };
  const boucleBip = () => {
    if (!actif) return;
    const frais = Date.now() - derniere < 6000;
    if (son && frais) bip();
    minuteurs.push(setTimeout(boucleBip, frais ? intervalleBip(lisse) : 600));
  };

  const arreter = async () => {
    actif = false;
    minuteurs.forEach(clearTimeout); minuteurs = [];
    try { await ecoute?.remove?.(); } catch { /* déjà retiré */ }
    ecoute = null;
    try { await ble()?.stopLEScan(); } catch { /* pas de scan */ }
    // Seulement NOTRE connexion : celle de l'appli Suunto reste.
    if (lien) { try { await ble()?.disconnect({ deviceId: lien }); } catch { /* déjà fermée */ } lien = null; }
    try { await audio?.close(); } catch { /* idem */ }
    audio = null;
    bChercher.textContent = '📡 Chercher ma montre';
    wrap.dataset.niveau = '';
  };

  // Montre connectée au téléphone (appli Suunto) : elle ne s'annonce plus ;
  // on ouvre notre propre connexion sur le même lien et on lit son signal.
  const parLien = async id => {
    mode = 'connectée au téléphone';
    await ble().connect({ deviceId: id, timeout: 10000 });
    lien = id;
    let ratés = 0;
    const lire = async () => {
      if (!actif) return;
      try {
        const { value } = await ble().readRssi({ deviceId: id });
        ratés = 0;
        mesure(parseFloat(value));
      } catch {
        if (++ratés >= 4) { journal.textContent = 'Connexion perdue : on écoute ses annonces.'; lien = null; return parAnnonces(); }
      }
      minuteurs.push(setTimeout(lire, 700));
    };
    lire();
  };

  // Sinon : on écoute ses annonces Bluetooth (adresse, nom, service ou fabricant Suunto).
  const parAnnonces = async () => {
    mode = 'annonces Bluetooth';
    const vues = new Map();
    ecoute = await ble().addListener('onScanResult', r => {
      const pourquoi = estLaMontre(r, { id: connu?.id, noms: OCEAN_NOMS, service: OCEAN_SERVICE });
      if (!pourquoi) return;
      const id = r?.device?.deviceId;
      vues.set(id, (vues.get(id) || 0) + 1);
      // Plusieurs Suunto autour (un binôme) : on suit celle qui est la nôtre, sinon la plus vue.
      const suivie = vues.has(connu?.id) ? connu.id : [...vues].sort((a, b) => b[1] - a[1])[0][0];
      if (id !== suivie) return;
      mode = `annonces Bluetooth (${pourquoi === 'adresse' ? 'ta montre' : pourquoi === 'nom' ? r.device.name : 'une Suunto'})`;
      mesure(Number(r.rssi));
    });
    await ble().requestLEScan({ allowDuplicates: true, scanMode: 2 });
  };

  const chercher = async () => {
    if (actif) { await arreter(); afficher(); return; }
    actif = true; lisse = NaN; derniere = 0; histo = [];
    bChercher.textContent = '⏹ Arrêter';
    journal.textContent = '';
    try { audio = new (window.AudioContext || window.webkitAudioContext)(); } catch { audio = null; }
    afficher();
    boucleBip();
    try {
      const b = ble();
      await b.initialize({});
      try { const { value } = await b.isEnabled(); if (!value) await b.requestEnable().catch(() => {}); } catch { /* pas grave */ }
      let connectee = null;
      try {
        const { devices = [] } = await b.getConnectedDevices({ services: [OCEAN_SERVICE] });
        connectee = devices.find(d => d.deviceId === connu?.id) || devices.find(d => OCEAN_NOMS.some(n => (d.name || '').startsWith(n))) || null;
      } catch { /* on écoutera les annonces */ }
      if (connectee) {
        try { await parLien(connectee.deviceId); } catch (e) { journal.textContent = `Connexion impossible (${e.message || e}) : on écoute ses annonces.`; await parAnnonces(); }
      } else await parAnnonces();
    } catch (e) {
      journal.textContent = `✗ ${e.message || e}`;
      await arreter();
    }
  };
  bChercher.onclick = chercher;

  // On quitte l'écran : on coupe tout.
  const surNav = () => { if (!wrap.isConnected) { arreter(); sonne.arreter(); window.removeEventListener('hashchange', surNav); } };
  window.addEventListener('hashchange', () => setTimeout(surNav, 50));

  const indices = el('details.card.tm-indices', { open: innerWidth > 700 && innerHeight > 860 },
    el('summary', { style: { fontWeight: '650', cursor: 'pointer' }, text: '🧭 Indices, et si la montre ne sonne pas' }),
    el('ul', {},
      el('li', { text: 'Pour la sonnerie : l’appli Suunto connectée à la montre, ses notifications activées (appli Suunto → la montre → Notifications), le carnet autorisé à envoyer des notifications, et le son des notifications activé sur la montre. Rien ne vient ? Verrouille le téléphone : certaines montres ne reçoivent les notifications que téléphone verrouillé.' }),
      el('li', { text: 'Mode « Ne pas déranger » (sur la montre ou sur le téléphone) : la montre reste muette. Dans ce cas, seul le chaud / froid au signal peut la retrouver.' }),
      parMontre ? el('li', { text: `Dernière plongée enregistrée par la montre : n°${parMontre.numero ?? '?'} · ${parMontre.lieuNom || ''}, le ${fmtDate(parMontre.date)}. Le sac de ce voyage ? Une poche de gilet ?` }) : null,
      vue ? el('li', { text: `Vue par le carnet ${ilYA(Date.now() - vue.at)} (signal ${vue.rssi} dBm).` }) : null,
      el('li', { text: 'Si l’appli Suunto se synchronise, la montre est à portée (10–30 m) : cherche dans le logement, pas dehors.' }),
      el('li', { text: 'Pas de signal du tout : batterie vide, ou Bluetooth coupé (mode avion). Une Suunto à plat ne s’annonce plus.' }),
      el('li', { text: 'Pourquoi passer par une notification ? Aucune commande Bluetooth connue ne fait sonner la montre directement (le protocole utilisé ne sert qu’à lire les plongées) ; envoyer des commandes inconnues à un ordinateur de plongée pourrait dérégler ses réglages.' })));

  if (!dispo.ok || dispo.moteur !== 'capacitor') {
    wrap.append(el('div.card', {},
      el('div', { style: { fontWeight: '650' }, text: '📡 Où est ma montre ?' }),
      el('div.hint', { text: dispo.moteur === 'capacitor' ? dispo.raison : 'La recherche au signal Bluetooth se fait dans l’APK Android du carnet (le navigateur ne donne pas la force du signal).' })),
    indices);
    return { title: 'Où est ma montre ?', node: wrap, back: true };
  }

  const carteSonner = sonne.dispo() ? el('div.card.tm-sonner', {},
    el('div', { style: { fontWeight: '650' }, text: '🔔 Faire sonner la montre' }),
    el('div.hint', { style: { margin: '4px 0 8px' }, text: 'Une notification toutes les 5 s pendant 2 min, relayée par l’appli Suunto : la montre bipe ou vibre.' }),
    bSonner, etatSonnerie) : null;

  const sortieTest = el('div');
  const bTester = el('button.btn.sm', { type: 'button', text: '🧪 Tester ce que ma montre accepte', onclick: async () => {
    bTester.disabled = true;
    try { await testerMontre(sortieTest); } finally { bTester.disabled = false; }
  } });
  const carteTest = el('details.card.tm-test-carte', {},
    el('summary', { style: { fontWeight: '650', cursor: 'pointer' }, text: '🧪 Sonnerie, réveil : ce que ta montre accepte' }),
    el('div.hint', { style: { margin: '6px 0 8px' }, text: 'L’appli Suunto sait faire sonner une montre et régler ses réveils, mais seulement pour les modèles qui l’annoncent. Ce test demande à ta montre si elle connaît ces fonctions : lecture seule, comme une synchro.' }),
    bTester, sortieTest);

  wrap.append(carteSonner || '',
    el('div.card.tm-carte', {},
      emoji, titre, detail, jauge,
      el('div.tm-bas', {}, chiffres, sens),
      el('div.btn-row.tm-boutons', {}, bChercher, bSon),
      journal),
    indices, carteTest);
  return { title: 'Où est ma montre ?', node: wrap, back: true };
}
