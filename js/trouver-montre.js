// ============================================================
//  Où est ma montre ? Chaud / froid au signal Bluetooth.
//
//  On ne connaît aucune commande pour faire sonner la Suunto Ocean (le
//  protocole repris de libdivecomputer ne sert qu'à lire le carnet, et
//  envoyer des commandes inconnues à un ordinateur de plongée n'est pas
//  une option). Mais la force du signal (RSSI, en dBm) dit si l'on s'en
//  approche : le téléphone bipe de plus en plus vite, comme un détecteur
//  de métaux.
//
//  Fonctions pures ici (testées par outils/trouver-montre-test.mjs) ;
//  l'écran est dans views/trouver-montre.js.
// ============================================================

/** Moyenne glissante : le RSSI saute de ±6 dBm d'une mesure à l'autre. */
export function lisser(precedent, mesure, alpha = 0.35) {
  if (!Number.isFinite(mesure)) return precedent;
  if (!Number.isFinite(precedent)) return mesure;
  return precedent + alpha * (mesure - precedent);
}

/** 0 (−100 dBm, limite de portée) → 1 (−50 dBm, à portée de main). */
export const proximite = rssi => (Number.isFinite(rssi) ? Math.max(0, Math.min(1, (rssi + 100) / 50)) : 0);

export const NIVEAUX = [
  { id: 'brulant', min: -58, emoji: '🔥', texte: 'Brûlant', detail: 'à portée de main : regarde autour de toi, dans le sac, sous les affaires' },
  { id: 'chaud', min: -68, emoji: '♨️', texte: 'Chaud', detail: 'tout près, sans doute dans la même pièce' },
  { id: 'tiede', min: -78, emoji: '🙂', texte: 'Tiède', detail: 'à quelques mètres' },
  { id: 'froid', min: -88, emoji: '🧊', texte: 'Froid', detail: 'plus loin : une autre pièce ?' },
  { id: 'glace', min: -Infinity, emoji: '❄️', texte: 'Glacé', detail: 'à la limite de portée' },
];

/** Le niveau (brûlant… glacé) d'un signal lissé. */
export function niveau(rssi) {
  if (!Number.isFinite(rssi)) return null;
  return NIVEAUX.find(n => rssi >= n.min);
}

/**
 * Tendance sur les dernières secondes : on se rapproche ou on s'éloigne ?
 * @param {Array<{t:number, rssi:number}>} historique  (lissé, du plus ancien au plus récent)
 * @returns {'rapproche'|'eloigne'|'stable'|null}
 */
export function tendance(historique, fenetreMs = 3000, seuil = 3) {
  if (!historique?.length) return null;
  const dernier = historique[historique.length - 1];
  const avant = [...historique].reverse().find(p => dernier.t - p.t >= fenetreMs);
  if (!avant) return null;
  const d = dernier.rssi - avant.rssi;
  return d >= seuil ? 'rapproche' : d <= -seuil ? 'eloigne' : 'stable';
}

/** L'intervalle entre deux bips du téléphone : lent quand c'est loin, presque continu tout près. */
export const intervalleBip = rssi => Math.round(1400 - proximite(rssi) * 1270);

/**
 * Est-ce la montre ? Son adresse mémorisée, son nom, le service Suunto,
 * ou l'identifiant du fabricant Suunto (0x009F) dans l'annonce.
 */
export function estLaMontre(r, { id = null, noms = [], service = '', fabricant = '0x009F' } = {}) {
  const d = r?.device || {};
  const nom = d.name || r?.localName || '';
  if (id && d.deviceId === id) return 'adresse';
  if (nom && noms.some(n => nom.startsWith(n))) return 'nom';
  const uuids = (r?.uuids || []).map(u => String(u).toLowerCase());
  if (service && uuids.includes(service.toLowerCase())) return 'service';
  const fab = Object.keys(r?.manufacturerData || {}).map(k => `0x${Number(k).toString(16).padStart(4, '0').toUpperCase()}`);
  if (fab.includes(fabricant)) return 'fabricant';
  return null;
}
