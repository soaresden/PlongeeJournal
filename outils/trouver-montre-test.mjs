// Où est ma montre ? Chaud / froid au signal Bluetooth.
import path from 'node:path';
import { fileURLToPath as __f2p, pathToFileURL as __p2u } from 'node:url';
const ROOT = __f2p(new URL('..', import.meta.url));
const T = await import(__p2u(path.join(ROOT, 'js/trouver-montre.js')).href);
const results = [];
const check = (name, cond, extra = '') => results.push((cond ? '  OK  ' : ' FAIL ') + name + (cond ? '' : ' -> ' + extra));

check('lissage : la 1re mesure telle quelle', T.lisser(NaN, -70) === -70);
check('lissage : un saut de 10 dBm amorti', T.lisser(-70, -60) === -66.5);
check('lissage : mesure absurde ignorée', T.lisser(-70, NaN) === -70);
check('proximité : bornes', T.proximite(-100) === 0 && T.proximite(-50) === 1 && T.proximite(-30) === 1 && T.proximite(-120) === 0);
check('niveaux : brûlant, chaud, tiède, froid, glacé', [-50, -65, -75, -85, -95].map(r => T.niveau(r).id).join() === 'brulant,chaud,tiede,froid,glace');
check('niveau : pas de signal', T.niveau(NaN) === null);
const h = [{ t: 0, rssi: -85 }, { t: 1000, rssi: -82 }, { t: 3500, rssi: -74 }];
check('tendance : on se rapproche', T.tendance(h) === 'rapproche');
check('tendance : on s’éloigne', T.tendance(h.map(p => ({ ...p, rssi: -160 - p.rssi }))) === 'eloigne');
check('tendance : trop tôt pour dire', T.tendance([{ t: 0, rssi: -80 }, { t: 1000, rssi: -60 }]) === null);
check('bips : lents loin, rapides tout près', T.intervalleBip(-98) > 1000 && T.intervalleBip(-52) < 250);
const opts = { id: 'AA:BB', noms: ['Suunto Ocean'], service: '61353090-8231-49cc-b57a-886370740041' };
check('reconnue : son adresse', T.estLaMontre({ device: { deviceId: 'AA:BB' } }, opts) === 'adresse');
check('reconnue : son nom', T.estLaMontre({ device: { deviceId: 'X', name: 'Suunto Ocean 1234' } }, opts) === 'nom');
check('reconnue : le fabricant Suunto (annonce sans nom)', T.estLaMontre({ device: { deviceId: 'Y' }, manufacturerData: { 159: '0102' } }, opts) === 'fabricant');
check('pas elle : un casque', T.estLaMontre({ device: { deviceId: 'Z', name: 'JBL' }, manufacturerData: { 87: '00' } }, opts) === null);

console.log(results.join('\n'));
const ko = results.filter(r => r.startsWith(' FAIL'));
console.log(`\n${results.length - ko.length}/${results.length} vérifications « où est ma montre »`);
if (ko.length) process.exit(1);
