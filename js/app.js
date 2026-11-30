// ============================================================
//  Point d'entrée de l'application
// ============================================================

import { $, $$, el, toast, fullName, fmtDate } from './lib.js';
import { route, onRender, navigate, match, startRouter, currentPath } from './router.js';
import { initStore, store } from './store.js';
import { modeActuel, synchroniser, vider, erreurGitHub, activerPartage, enPartage } from './store-github.js';
import { configGitHub, estConfigure } from './github.js';
import { appliquerTheme } from './theme.js';
import * as sync from './sync.js';
import { verifierEnFond, ecarter } from './maj-apk.js';
import { envoyerEnAttente as envoyerPhotos } from './photos.js';

import { divesView, diveView }            from './views/dives.js';
import { diveFormView }                   from './views/dive-form.js';
import { diversView, diverFormView }      from './views/divers.js';
import { buddiesView, buddyFormView }     from './views/buddies.js';
import { statsView }                      from './views/stats.js';
import { reglagesView }                   from './views/reglages.js';
import { suuntoView }                     from './views/suunto.js';
import { suuntoCloudView }                from './views/suunto-cloud.js';
import { verifierEtat, chargerLiaison, echangerCode, sauverLiaison } from './suunto-cloud.js';
import { montreView }                     from './views/montre.js';
import { montreAideView }                 from './views/montre-aide.js';
import { urgenceView }                    from './views/urgence.js';
import { seanceFormView }                 from './views/seances.js';
import { cvView }                         from './views/cv.js';
import { mn90View }                       from './views/mn90.js';

// ---------- Un carnet partagé (lien « ?voir=… ») ----------
// Les anciens liens portaient une clé après le « # » : on la garde le temps
// de l'onglet, puis l'adresse redevient celle de l'appli.
const PARTAGE_ID = new URLSearchParams(location.search).get('voir');
if (PARTAGE_ID) {
  const k = /(?:^#|&)k=([A-Za-z0-9_-]+)/.exec(location.hash)?.[1];
  try { if (k) sessionStorage.setItem(`plongee-journal:partage:${PARTAGE_ID}`, k); } catch { /* privé */ }
  if (k || !location.hash.startsWith('#/')) history.replaceState(null, '', `${location.pathname}${location.search}#/cv`);
  document.documentElement.classList.add('partage');
}

// ---------- L'écran d'ouverture ----------
// Pour un carnet partagé aussi : signé du prénom de celui qui partage,
// connu dès que son carnet est chargé (pendant l'animation).
let signatureVisite = '';
import('./splash.js')
  .then(m => m.ouvrirSplash(PARTAGE_ID ? { signature: () => signatureVisite } : {}))
  .catch(() => document.getElementById('splash-pre')?.remove());

// ---------- Langue : français ou anglais (interrupteur dans la barre du haut) ----------
import('./langue.js').then(m => {
  document.getElementById('topbar')?.insertBefore(m.boutonLangue(), document.getElementById('topActions'));
  m.appliquerLangue();
}).catch(() => {});

// ---------- Routes ----------
route('dives',            divesView);
route('stats',            statsView);
route('dive/new',         diveFormView);
route('dive/ancienne',    () => diveFormView({ ancienne: true }));
route('dive/:id',         diveView);
route('dive/:id/edit',    diveFormView);
route('divers',           diversView);
route('diver/new',        diverFormView);
route('diver/:id',        diverFormView);
route('buddies',          buddiesView);
route('buddy/new',        buddyFormView);
route('buddy/:id',        buddyFormView);
route('reglages',         reglagesView);
route('setup',            reglagesView);   // ancien lien
route('suunto',           suuntoView);
route('suunto-cloud',     suuntoCloudView);
route('montre',           montreView);
route('visites',          async () => (await import('./views/visites.js')).visitesView());
route('corps',            async () => (await import('./views/corps.js')).corpsView());
route('oxygene',          async () => (await import('./views/oxygene.js')).oxygeneView());
route('oxygene/:date',    async p => (await import('./views/oxygene.js')).oxygeneView(p));
route('videos',           async () => (await import('./views/videos.js')).videosView());
route('montre-aide',      montreAideView);
route('trouver-montre',   async () => (await import('./views/trouver-montre.js')).trouverMontreView());
route('urgence',          urgenceView);
route('cv',               cvView);
route('mn90',             mn90View);
// Les séances s'affichent dans l'écran Plongées (onglet « Séances »).
route('seances',          () => { try { localStorage.setItem('plongee-journal:discipline', 'seances'); } catch { /* privé */ } return divesView(); });
route('seance/new',       seanceFormView);
route('seance/:id',       seanceFormView);

const viewEl  = $('#view');
const titleEl = $('#topTitle');
const backBtn = $('#backBtn');
const actions = $('#topActions');
const identEl = $('#topIdent');

appliquerTheme();

// ------------------------------------------------------------
//  Indicateur d'état du carnet : GitHub ou local, en un coup d'œil
// ------------------------------------------------------------

const syncBtn = el('button.etat-pill', { type: 'button', title: 'État du carnet' });

const ETATS = {
  ok:      { icone: 'i-cloud',   court: 'GitHub',     classe: 'ok',      label: 'Synchronisé avec GitHub' },
  syncing: { icone: 'i-sync',    court: 'Synchro…',   classe: 'syncing', label: 'Synchronisation en cours' },
  pending: { icone: 'i-sync',    court: 'En attente', classe: 'pending', label: 'Modifications à envoyer' },
  offline: { icone: 'i-offline', court: 'Hors ligne', classe: 'offline', label: 'GitHub injoignable' },
  local:   { icone: 'i-device',  court: 'Local',      classe: 'local',   label: 'Mode local' },
  error:   { icone: 'i-alert',   court: 'Erreur',     classe: 'error',   label: 'Problème de synchronisation' },
  partage: { icone: 'i-carte',   court: 'Lecture',    classe: 'local',   label: 'Carnet partagé — lecture seule' },
};

const svg = id => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('class', 'ico');
  const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  u.setAttribute('href', '#' + id);
  s.append(u);
  return s;
};

sync.onSyncChange(s => {
  const look = ETATS[s.state] ?? ETATS.local;
  syncBtn.className = `etat-pill ${look.classe}`;
  syncBtn.replaceChildren(svg(look.icone), el('span.etat-court', { text: look.court }));
  syncBtn.title = s.detail ? `${look.label} — ${s.detail}` : look.label;
  syncBtn.setAttribute('aria-label', syncBtn.title);
});

syncBtn.onclick = async () => {
  const s = sync.status();
  if (s.state === 'partage') return toast('Carnet partagé : lecture seule');
  if (s.state === 'local' || s.state === 'error') return navigate('reglages');
  toast('Synchronisation…');
  const change = await synchroniser().catch(() => false);
  const apres = sync.status();
  toast(apres.state === 'ok' ? 'Carnet à jour avec GitHub' : (apres.detail || 'GitHub injoignable'),
    apres.state === 'error');
  if (change) navigate(currentPath(), true);
};

const settingsBtn = el('button.icon-btn.btn-reglages', { title: 'Réglages', 'aria-label': 'Réglages',
  onclick: () => navigate('reglages') }, svg('i-gear'));

// Le thème : un bouton, et un volet qui change les couleurs en direct.
actions.append(syncBtn, settingsBtn);

// ------------------------------------------------------------
//  Bandeau d'ouverture : « connecté à GitHub » ou « mode local »
// ------------------------------------------------------------

const bandeau = $('#bandeau');
let minuteurBandeau = null;

function afficherBandeau({ classe, icone, titre, texte, action, duree = 5000, surFermer }) {
  clearTimeout(minuteurBandeau);
  bandeau.className = `bandeau ${classe}`;
  bandeau.replaceChildren(...[
    svg(icone),
    el('div.bandeau-txt', {}, el('b', { text: titre }), texte ? el('span', { text: texte }) : null),
    action ? el('button.btn.sm', { type: 'button', text: action.label, onclick: action.onclick }) : null,
    el('button.bandeau-x', { type: 'button', 'aria-label': 'Fermer', text: '×',
      onclick: () => { bandeau.hidden = true; surFermer?.(); } }),
  ].filter(Boolean));    // un « null » passé à replaceChildren s'afficherait en texte
  bandeau.hidden = false;
  if (duree) minuteurBandeau = setTimeout(() => { bandeau.hidden = true; }, duree);
}

async function annoncerConnexion() {
  annoncerMiseAJour().catch(() => {});
  const cfg = configGitHub();
  const depot = `${cfg.owner}/${cfg.repo}`;
  const { store } = await import('./store.js');
  const id = await store.getActiveDiverId();
  const n = id ? (await store.stats(id)).count : 0;      // baptêmes non comptés
  const plongees = `${n} plongée${n > 1 ? 's' : ''}`;
  const m = modeActuel();

  if (m === 'github') {
    afficherBandeau({ classe: 'ok', icone: 'i-cloud', titre: 'Connecté à GitHub',
      texte: `${depot} · ${plongees} · sauvegarde en direct` });
  } else if (m === 'local') {
    afficherBandeau({ classe: 'local', icone: 'i-device', titre: 'Mode local',
      texte: `${plongees} sur cet appareil uniquement — rien n’est envoyé sur GitHub`,
      action: { label: 'Brancher GitHub', onclick: () => { bandeau.hidden = true; navigate('reglages'); } },
      duree: 9000 });
  } else if (m === 'github-hors-ligne') {
    afficherBandeau({ classe: 'offline', icone: 'i-offline', titre: 'Hors ligne',
      texte: `Copie de l’appareil (${plongees}). Tes modifications partiront sur ${depot} au retour du réseau.`,
      duree: 8000 });
  } else {
    afficherBandeau({ classe: 'error', icone: 'i-alert', titre: 'GitHub ne répond pas comme prévu',
      texte: erreurGitHub(),
      action: { label: 'Réglages', onclick: () => { bandeau.hidden = true; navigate('reglages'); } },
      duree: 0 });
  }
}

// ------------------------------------------------------------
//  Nouvelle version de l'APK : annoncée une fois par jour au plus,
//  après le bandeau de connexion pour ne pas le recouvrir.
// ------------------------------------------------------------

async function annoncerMiseAJour() {
  const res = await verifierEnFond();
  if (!res) return;
  const d = res.derniere;
  const montrer = () => afficherBandeau({
    classe: 'ok', icone: 'i-sync', titre: `Nouvelle version de l’appli : ${d.version}`,
    texte: `Tu as la ${res.installee.version}. Téléchargement depuis ton GitHub, Android te demandera de confirmer.`,
    action: { label: 'Mettre à jour', onclick: () => {
      bandeau.hidden = true;
      // Téléchargée dans l'appli (barre de chargement en bas de l'écran),
      // puis l'installateur d'Android s'ouvre.
      import('./views/maj-progres.js').then(m => m.miseAJourFlottante(d));
    } },
    duree: 0,
    surFermer: () => ecarter(d.build),
  });
  // Le bandeau de connexion part tout seul ; une erreur GitHub, elle, reste.
  const attendre = (essais) => {
    if (bandeau.hidden) return montrer();
    if (essais > 0) setTimeout(() => attendre(essais - 1), 1500);
  };
  attendre(20);
}

// ------------------------------------------------------------
//  Rendu
// ------------------------------------------------------------

const scrollMemory = new Map();
let lastPath = null;
let booted = false;

async function ensureStore() {
  if (booted) return;
  if (PARTAGE_ID) return ouvrirPartage();
  await initStore();
  booted = true;
  await majFicheUrgence();

  // Le carnet de l'appareil est affiché tout de suite ; GitHub est
  // consulté en parallèle et l'écran se met à jour s'il apporte du neuf.
  if (modeActuel() === 'local') { annoncerConnexion(); entretienDeFond(); return; }
  synchroniser()
    .then(change => { if (change) navigate(currentPath(), true); })
    .catch(() => {})
    .finally(() => { annoncerConnexion(); envoyerPhotos().catch(() => {}); entretienDeFond(); });
}

/** Lecture seule : on charge le carnet partagé, rien d'autre ne tourne. */
async function ouvrirPartage() {
  let cle = '';
  try { cle = sessionStorage.getItem(`plongee-journal:partage:${PARTAGE_ID}`) || ''; } catch { /* privé */ }
  try {
    const { lirePartage } = await import('./partage.js');
    const donnees = await lirePartage(PARTAGE_ID, cle);
    activerPartage(donnees);
    await initStore();
    booted = true;
    const { store } = await import('./store.js');
    const moi = await store.getDiver(await store.getActiveDiverId());
    signatureVisite = moi?.prenom || '';
    // « Qui es-tu ? » : prénom, et une plongée faite ensemble (le mot de passe).
    const { accueilVisiteur } = await import('./views/accueil-visiteur.js');
    // Les visites sont aussi écrites dans ma feuille Google, si j'en ai une.
    (await import('./visites.js')).brancherFeuille(donnees.partage?.feuille || '');
    await accueilVisiteur({ id: PARTAGE_ID, proprio: moi?.prenom || 'moi', dives: donnees.dives || [], buddies: donnees.buddies || [],
      canal: donnees.partage?.canal || '' });
    afficherBandeau({ classe: 'partage', icone: 'i-carte', duree: 7000,
      titre: `Carnet de ${moi?.prenom || 'plongée'}`, texte: 'Partagé en lecture seule : tu peux tout regarder, rien n’est modifiable.' });
  } catch (e) {
    booted = true;
    activerPartage({ divers: [], dives: [], buddies: [], seances: [], certifs: [] });
    await initStore();
    afficherBandeau({ classe: 'error', icone: 'i-alert', duree: 0, titre: 'Carnet partagé indisponible', texte: e.message });
  }
}

/** Numéros dans l'ordre des dates, eau douce / salée d'après le GPS. */
function entretienDeFond() {
  // Qui a regardé mon carnet partagé depuis la dernière fois : tout de
  // suite, sans attendre le reste de l'entretien (qui peut être long).
  import('./entretien.js')
    .then(m => m.relireLesVisites())
    .then(nouvelles => annoncerVisites(nouvelles || []))
    .catch(() => majOeil())
    .finally(() => suivreLesVisites());
  import('./entretien.js')
    .then(m => m.entretenir({ visites: false }))
    .then(r => {
      if ((r.numeros || r.lieux) && ['dives', 'stats'].includes(currentPath())) navigate(currentPath(), true);
    })
    .catch(() => {});
}

// ------------------------------------------------------------
//  Les visites de mon carnet partagé : le 👀 de la barre du haut
//  (nombre de visites pas encore vues), un pop-up à chaque nouvelle
//  visite, et une relecture toutes les 2 minutes tant que l'appli est
//  ouverte.
// ------------------------------------------------------------

let oeil = null;
async function majOeil() {
  if (PARTAGE_ID) return;
  try {
    const { store } = await import('./store.js');
    if (!(await store.getSettings()).partage?.canal && !oeil) return;
    const { visitesNonVues } = await import('./views/visites.js');
    const n = await visitesNonVues();
    if (!oeil) {
      oeil = document.createElement('button');
      oeil.className = 'icon-btn btn-visites';
      oeil.type = 'button';
      oeil.title = 'Historique des visites de ton carnet partagé';
      oeil.onclick = () => navigate('visites');
      document.getElementById('topbar')?.insertBefore(oeil, document.getElementById('topActions'));
    }
    oeil.innerHTML = `👀${n ? `<span class="pastille-compte">${n}</span>` : ''}`;
  } catch { /* jamais bloquant */ }
}
document.addEventListener('pj-visites-vues', () => majOeil());

// Un thème choisi : l'écran affiché se redessine aussitôt (graphiques, carte,
// pastilles prennent les nouvelles couleurs) — sauf un formulaire en cours.
document.addEventListener('theme-change', () => {
  const ch = currentPath();
  if (/\/edit$|\/new$|^dive\/ancienne/.test(ch)) return;
  navigate(ch, true);
});

async function annoncerVisites(nouvelles) {
  await majOeil();
  const entrees = nouvelles.filter(v => v.genre !== 'parcours');
  if (!entrees.length) return;
  const { popupNouvellesVisites } = await import('./views/visites.js');
  // La visite (= la session) de chaque nouveau message d'entrée.
  popupNouvellesVisites(new Set(entrees.map(v => v.sid || v.id)));
}

let suiviVisites = null;
function suivreLesVisites() {
  if (suiviVisites || PARTAGE_ID) return;
  suiviVisites = setInterval(async () => {
    if (document.hidden) return;
    try {
      const { relireLesVisites } = await import('./entretien.js');
      annoncerVisites(await relireLesVisites());
    } catch { /* hors ligne */ }
  }, 120000);
}

/**
 * Recopie localement l'essentiel de la fiche plongeur, pour que les
 * secours y accèdent même sans réseau.
 */
async function majFicheUrgence() {
  try {
    const { store } = await import('./store.js');
    const { memoriser } = await import('./urgence.js');
    const id = await store.getActiveDiverId();
    if (!id) return;
    const [diver, st] = await Promise.all([store.getDiver(id), store.stats(id)]);
    memoriser(diver, st?.niveau || '');
  } catch { /* jamais bloquant */ }
}

onRender(async path => {
  if (lastPath) scrollMemory.set(lastPath, viewEl.scrollTop);

  const m = match(path);
  if (!m) { navigate('dives', true); return; }
  // Lecture seule : les écrans de saisie et de réglage restent fermés.
  if (PARTAGE_ID && /^(reglages|setup|suunto|suunto-cloud|montre|montre-aide|trouver-montre|urgence|dive\/new|seance\/new|buddy\/new)$|\/edit$|^buddy\/|^diver\/|^seance\//.test(path)) {
    navigate('dives', true); return;
  }

  // La fiche d'urgence reste lisible quoi qu'il arrive : elle n'attend
  // pas le chargement du carnet.
  if (path.split('/')[0] !== 'urgence') {
    try {
      await ensureStore();
    } catch (e) {
      viewEl.innerHTML = '';
      viewEl.append(el('div.empty', {},
        el('span.big', { text: '⚠️' }),
        'Impossible de charger le carnet.',
        el('div.hint', { text: e.message }),
        el('div', { style: { marginTop: '18px' } },
          el('button.btn.primary', { text: 'Réglages', onclick: () => navigate('reglages') }))));
      titleEl.textContent = 'Erreur';
      return;
    }
  }

  viewEl.setAttribute('aria-busy', 'true');

  let result;
  try {
    result = await m.handler(m.params);
  } catch (e) {
    console.error(e);
    result = {
      title: 'Erreur',
      node: el('div.empty', {},
        el('span.big', { text: '⚠️' }),
        'Un problème est survenu.',
        el('div.hint', { text: e.message })),
    };
  }

  viewEl.innerHTML = '';
  // Un écran « plein » (MN90) prend toute la place, sans marges.
  document.body.classList.toggle('vue-pleine', !!result.plein);
  viewEl.append(result.node);
  viewEl.removeAttribute('aria-busy');
  titleEl.textContent = result.title || 'Carnet de plongée';

  // Identité du carnet dans la barre du haut : ces deux lignes n'ont pas
  // besoin d'une carte à elles seules, et la place gagnée revient au
  // contenu — c'est visible sur le calendrier.
  // Toujours là, sur chaque écran : le toucher montre « qui je suis ».
  const identite = result.identite || await identiteParDefaut();
  identEl.innerHTML = '';
  identEl.hidden = !identite;
  if (identite) {
    const { nom, prenom, compte, derniere } = identite;
    if (!PARTAGE_ID) import('./splash.js').then(m => m.retenirPrenom(prenom)).catch(() => {});
    identEl.append(
      el('span.ident-txt', {},
        // Le prénom seul : le nom complet est sur « Qui je suis », en touchant.
        el('span.ident-nom', {}, el('span', { text: prenom || nom })),
        el('span.ident-sous', { text: derniere ? `${compte} · ${derniere}` : String(compte) })),
      el('span.ident-ico', { html: '<svg class="ico"><use href="#i-carte"/></svg>' }));
    identEl.title = 'Qui je suis, en plongée';
    identEl.onclick = () => navigate('cv');
    document.body.classList.add('avec-ident');
  } else {
    document.body.classList.remove('avec-ident');
  }
  document.title = (result.title ? result.title + ' · ' : '') + 'Carnet de plongée';
  backBtn.hidden = !result.back;

  const root = path.split('/')[0];
  const tabFor = {
    dives: 'dives', dive: path === 'dive/new' ? 'dive/new' : 'dives',
    divers: 'divers', diver: 'divers',
    buddies: 'buddies', buddy: 'buddies', stats: 'stats',
    reglages: 'reglages', mn90: 'mn90', cv: 'divers', suunto: 'divers', 'suunto-cloud': 'divers', montre: 'divers', 'montre-aide': 'divers', 'trouver-montre': 'divers', videos: 'divers', visites: 'divers', urgence: 'divers', corps: 'stats',
    seances: 'dives', seance: 'dives',
  }[root];
  $$('#tabbar .tab').forEach(t => t.classList.toggle('active', t.dataset.route === tabFor));

  viewEl.scrollTop = scrollMemory.get(path) ?? 0;
  lastPath = path;
});

/** Nom et compte du carnet actif, pour la barre du haut. */
async function identiteParDefaut() {
  try {
    const id = await store.getActiveDiverId();
    if (!id) return null;
    const [diver, st] = await Promise.all([store.getDiver(id), store.stats(id)]);
    return {
      nom: fullName(diver) || 'Carnet',
      prenom: diver?.prenom || '',
      compte: `${st.count} plongée${st.count > 1 ? 's' : ''}`,
      derniere: st.lastDate ? fmtDate(st.lastDate) : '',
    };
  } catch { return null; }
}

// ------------------------------------------------------------
//  Navigation
// ------------------------------------------------------------

$$('#tabbar .tab').forEach(tab => tab.addEventListener('click', async () => {
  // Le thème n'est pas une page : un volet, les couleurs changent en direct.
  if (tab.dataset.action === 'theme') return (await import('./volet-theme.js')).basculerVoletTheme();
  navigate(tab.dataset.route);
}));

backBtn.addEventListener('click', () => {
  if (history.length > 1) history.back();
  else navigate('cv', true);
});

// ------------------------------------------------------------
//  Retour au premier plan, retour du réseau
//
//  Un autre appareil a peut-être écrit entre-temps, ou des
//  modifications attendent le réseau : on synchronise sans rien
//  demander.
// ------------------------------------------------------------

let dernierEssai = 0;
async function resynchroniser(force = false) {
  if (!booted || modeActuel() === 'local') return;
  if (document.hidden) { vider(); return; }          // on part : on pousse ce qui attend
  if (!force && Date.now() - dernierEssai < 15000) return;
  dernierEssai = Date.now();
  const avant = modeActuel();
  const change = await synchroniser().catch(() => false);
  // Les photos du carnet papier prises hors ligne partent aussi.
  envoyerPhotos().catch(() => {});
  if (change) {
    toast('Carnet mis à jour depuis GitHub');
    navigate(currentPath(), true);
  } else if (avant !== 'github' && modeActuel() === 'github') {
    toast('GitHub retrouvé — carnet synchronisé');
  }
}

window.addEventListener('online', () => resynchroniser(true));
document.addEventListener('visibilitychange', () => resynchroniser());
window.addEventListener('pagehide', () => { vider(); });
// Filet : des modifications en attente sont retentées chaque minute.
setInterval(() => {
  const s = sync.status().state;
  if (s === 'pending' || s === 'offline') resynchroniser(true);
}, 60000);

// ------------------------------------------------------------
//  Service worker (mode hors-ligne)
// ------------------------------------------------------------

// Dans l'APK, les fichiers sont déjà dans l'application : pas de cache à tenir.
if ('serviceWorker' in navigator && location.protocol.startsWith('http') && !window.Capacitor) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(new URL('../sw.js', import.meta.url))
      .catch(err => console.warn('Service worker non enregistré', err));
  });
}

window.addEventListener('error', e => {
  if (String(e.message || '').includes('QuotaExceeded')) {
    toast('Mémoire du navigateur pleine — exporte tes saisies puis allège les tampons.', true);
  }
});

// ------------------------------------------------------------
//  Retour de Suunto après « Connecter mon compte » :
//  …/PlongeeJournal/?code=…&state=… → jetons, puis Réglages.
// ------------------------------------------------------------

async function retourSuunto() {
  const q = new URLSearchParams(location.search);
  if (!q.has('state') || !(q.has('code') || q.has('error'))) return;
  const code = q.get('code');
  const etatOk = verifierEtat(q.get('state'));
  const refus = q.get('error');
  // L'adresse est nettoyée tout de suite : le code ne sert qu'une fois.
  history.replaceState(null, '', `${location.pathname}#/reglages`);
  if (refus) { toast(`Suunto : connexion refusée (${refus})`, true); return; }
  if (!etatOk) { toast('Retour de Suunto inattendu ou trop ancien : relance « Connecter mon compte ».', true); return; }
  let reliee = null;
  try {
    const { liaison, sha } = await chargerLiaison();
    reliee = await echangerCode(liaison, code);
    await sauverLiaison(reliee, { sha, message: 'Suunto : compte relié' });
    toast(estConfigure()
      ? `Compte Suunto relié${reliee.compte ? ` (${reliee.compte})` : ''} ✓`
      : 'Compte Suunto relié sur cet appareil seulement : branche GitHub ici pour que le téléphone le retrouve.',
      !estConfigure());
  } catch (e) {
    // Relié ici, mais l'écriture sur GitHub a échoué : la copie locale
    // sera remontée au prochain chargement des réglages.
    toast(reliee ? `Compte Suunto relié ici, mais pas encore sur GitHub (${e.message}) : rouvre les réglages.`
      : `Suunto : ${e.message}`, true);
  }
  if (currentPath() === 'reglages') navigate('reglages', true);
}

retourSuunto();
startRouter();
