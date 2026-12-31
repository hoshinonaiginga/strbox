// Partite di oggi e dei prossimi giorni, da TheSportsDB (chiave pubblica gratuita). Si tengono su disco: si vedono subito e anche senza internet.
import type { Fixture, League, SportInfo } from '../shared/protocol.ts';
import { isObject, readJson, writeJson } from './settings.ts';
import { download, logUnexpected } from './source.ts';

const API = process.env.STREAMBOX_SPORTSDB || 'https://www.thesportsdb.com/api/v1/json/123';
const TIMEOUT_MS = 15_000;
const MAX_BYTES = 2 * 1024 * 1024;
/** La chiave gratuita concede poche richieste al minuto: si va piano, tanto è un lavoro in sottofondo. */
const PAUSE_MS = process.env.STREAMBOX_SPORTSDB ? 50 : 4000;
const HOUR = 3_600_000;
const REFRESH_MS = 6 * HOUR;
/** Quello che non è arrivato si richiede dopo un po'. */
const RETRY_MS = HOUR / 12;
const DAYS_AHEAD = 14;

type Kind = 'squadre' | 'gara';
/** `next`: le giornate sono numerate di seguito e si può chiedere anche quella dopo. `hours`: durata, poi la partita sparisce. */
interface Source extends League {
  kind: Kind;
  next: boolean;
  hours: number;
  /** Campionato americano: mezzanotte è un orario vero, le 19 di New York, e i turni sono settimane. */
  american?: true;
}

/** Dove si vedono di solito, stagione 2026-27: verificato a dicembre 2026, da ricontrollare ogni estate. Gli sport compaiono in quest'ordine. */
const LEAGUES: Source[] = [
  { id: '4332', name: 'Serie A', sport: 'Calcio', where: ['dazn', 'sky', 'now'], note: 'DAZN ha tutte le partite. Su Sky e NOW ce ne sono tre a giornata.', kind: 'squadre', next: true, hours: 2 },
  { id: '4506', name: 'Coppa Italia', sport: 'Calcio', where: ['infinity'], note: 'In chiaro sui canali Mediaset.', kind: 'squadre', next: false, hours: 3 },
  { id: '4480', name: 'Champions League', sport: 'Calcio', where: ['sky', 'now', 'prime'], note: 'Su Sky e NOW. La partita migliore del mercoledì è solo su Prime Video.', kind: 'squadre', next: false, hours: 3 },
  { id: '4481', name: 'Europa League', sport: 'Calcio', where: ['sky', 'now'], note: '', kind: 'squadre', next: false, hours: 3 },
  { id: '4394', name: 'Serie B', sport: 'Calcio', where: ['dazn'], note: '', kind: 'squadre', next: true, hours: 2 },
  { id: '4398', name: 'Serie C', sport: 'Calcio', where: ['sky', 'now'], note: '', kind: 'squadre', next: true, hours: 2 },
  { id: '4433', name: 'Basket Serie A', sport: 'Basket', where: ['sky', 'now'], note: 'Su Sky e NOW due partite a giornata, una al mese in chiaro su Cielo. Le altre su LBA TV.', kind: 'squadre', next: true, hours: 2 },
  { id: '4546', name: 'Eurolega', sport: 'Basket', where: ['sky', 'now'], note: 'Su Sky e NOW, con tutte le partite di Milano e della Virtus Bologna.', kind: 'squadre', next: true, hours: 2 },
  { id: '4380', name: 'NHL', sport: 'Hockey', where: ['disney'], note: 'Su Disney+, nella sezione ESPN. In Italia è quasi sempre notte.', kind: 'squadre', next: false, hours: 3, american: true },
  { id: '4544', name: 'SuperLega', sport: 'Pallavolo', where: ['dazn', 'raiplay'], note: 'Le principali su DAZN, qualcuna in chiaro su Rai Sport.', kind: 'squadre', next: true, hours: 2 },
  { id: '4584', name: 'Serie A1 femminile', sport: 'Pallavolo', where: ['dazn', 'raiplay'], note: 'Su DAZN, qualcuna anche in chiaro su Rai Sport.', kind: 'squadre', next: true, hours: 2 },
  { id: '4714', name: 'Sei Nazioni', sport: 'Rugby', where: ['sky', 'now'], note: 'Per il 2027 non è ancora stato annunciato. Nel 2026 era su Sky e NOW, con l\'Italia anche in chiaro su TV8.', kind: 'squadre', next: true, hours: 2 },
  { id: '4446', name: 'United Rugby Championship', sport: 'Rugby', where: ['sky', 'now'], note: 'Su Sky e NOW, con tutte le partite di Benetton e Zebre.', kind: 'squadre', next: true, hours: 2 },
  { id: '4370', name: 'Formula 1', sport: 'Motori', where: ['sky', 'now'], note: 'Alcune gare sono anche in chiaro su TV8.', kind: 'gara', next: false, hours: 2 },
  { id: '4407', name: 'MotoGP', sport: 'Motori', where: ['sky', 'now'], note: 'Alcune gare sono anche in chiaro su TV8.', kind: 'gara', next: false, hours: 1 },
];

/** Il calendario scrive molti nomi all'inglese. */
const TEAMS: Record<string, string> = {
  'AC Milan': 'Milan', 'Inter Milan': 'Inter', 'Inter Milan U23': 'Inter U23', 'Hellas Verona': 'Verona', 'Bayern Munich': 'Bayern Monaco', Barcelona: 'Barcellona',
  'Slavia Prague': 'Slavia Praga', 'Sparta Prague': 'Sparta Praga', 'Red Bull Salzburg': 'Salisburgo', 'RB Leipzig': 'Lipsia',
  Stuttgart: 'Stoccarda', 'Club Brugge': 'Bruges', 'AEK Athens': 'AEK Atene', Marseille: 'Marsiglia', Lyon: 'Lione', Lille: 'Lilla', Nice: 'Nizza', 'Sporting CP': 'Sporting Lisbona',
  Olympiacos: 'Olympiakos', 'Red Star Belgrade': 'Stella Rossa', 'FC Copenhagen': 'Copenaghen', 'Eintracht Frankfurt': 'Eintracht Francoforte', Freiburg: 'Friburgo',
  // Basket: i nomi per intero non entrano in una riga.
  'Pallacanestro Varese': 'Varese', 'Pallacanestro Cantù': 'Cantù', 'Pallacanestro Reggiana': 'Reggio Emilia', 'Pallacanestro Trieste': 'Trieste', 'Reyer Venezia Mestre': 'Reyer Venezia',
  'Scafati Basket': 'Scafati', 'Scaligera Basket Verona': 'Scaligera Verona', 'Universo Treviso Basket': 'Treviso', 'Virtus Pallacanestro Bologna': 'Virtus Bologna',
  'Derthona Basket': 'Tortona',
  'FC Barcelona Basquet': 'Barcellona', 'Real Madrid Baloncesto': 'Real Madrid', 'Valencia Basket': 'Valencia', 'Bayern München Basketball': 'Bayern Monaco', 'KK Crvena zvezda': 'Stella Rossa',
  'KK Partizan': 'Partizan', 'BC Žalgiris': 'Žalgiris', 'Olympiacos BC': 'Olympiakos', 'Panathinaikos BC': 'Panathinaikos', 'Maccabi Tel Aviv BC': 'Maccabi Tel Aviv', 'Hapoel Tel Aviv BC': 'Hapoel Tel Aviv',
  'Anadolu Efes SK': 'Anadolu Efes', 'Fenerbahçe Basketbol': 'Fenerbahçe', 'Besiktas Basketbol': 'Besiktas', 'Lyon-Villeurbanne': 'Villeurbanne', 'Paris Basketball': 'Paris', 'Dubai Basketball': 'Dubai',
  'Italy Rugby': 'Italia', 'France Rugby': 'Francia', 'Ireland Rugby': 'Irlanda', 'England Rugby': 'Inghilterra', 'Scotland Rugby': 'Scozia', 'Wales Rugby': 'Galles', 'Cardiff Rugby': 'Cardiff', 'The Sharks': 'Sharks',
};
const PLACES: Record<string, string> = {
  Canadian: 'Canada', Spanish: 'Spagna', Italian: 'Italia', British: 'Gran Bretagna', Hungarian: 'Ungheria', Belgian: 'Belgio', Dutch: 'Olanda', Austrian: 'Austria', Australian: 'Australia',
  Chinese: 'Cina', Japanese: 'Giappone', 'Saudi Arabian': 'Arabia Saudita', 'United States': 'Stati Uniti', 'Mexico City': 'Messico', Brazilian: 'Brasile', Brazil: 'Brasile',
  Thailand: 'Thailandia', France: 'Francia', Spain: 'Spagna', Italy: 'Italia', Netherlands: 'Olanda', Germany: 'Germania', Hungary: 'Ungheria', Japan: 'Giappone', Portugal: 'Portogallo',
  Catalonia: 'Catalogna', 'Great Britain': 'Gran Bretagna', 'Czech Republic': 'Repubblica Ceca', Americas: 'Americhe', Aragon: 'Aragona',
};

type Known = Pick<Source, 'id' | 'kind' | 'next' | 'american'>;

/** Le coppe numerano i turni con le squadre rimaste: 16 sono gli ottavi. */
const CUP: Record<number, string> = { 32: 'sedicesimi di finale', 16: 'ottavi di finale', 8: 'quarti di finale', 4: 'semifinale' };
const EUROPE = new Set(['4480', '4481']);
function stage(league: Known, round: number): string {
  if (!round || league.american) return '';
  return league.next || (EUROPE.has(league.id) && round <= 8) ? `giornata ${round}` : CUP[round] ?? '';
}

const text = (v: unknown, max = 120) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const web = (v: unknown) => (/^https:\/\/\S+$/.test(text(v, 500)) ? text(v, 500) : null);

/** Dei fine settimana di gara contano qualifiche, sprint e gran premio: le prove libere no. */
export function raceName(event: string): string | null {
  const m = /^(.+?)(?: Grand Prix| GP)?(?: (Sprint Race|Sprint|Qualifying|Qualifying 2))?$/.exec(event);
  if (!m || /practice|sprint qualifying|qualifying 1$|warm|test/i.test(event)) return null;
  const session = m[2]?.startsWith('Sprint') ? ', sprint' : m[2] ? ', qualifiche' : '';
  return `GP ${PLACES[m[1]!] ?? m[1]}${session}`;
}

export function parseFixture(data: unknown, league: Known): Fixture | null {
  if (!isObject(data)) return null;
  const id = text(data.idEvent);
  const day = text(data.dateEvent);
  if (!id || !/^\d{4}-\d\d-\d\d$/.test(day)) return null;
  const time = text(data.strTime);
  // Mezzanotte in punto vuol dire "orario non ancora deciso".
  const timed = /^\d\d:\d\d/.test(time) && (league.american || !time.startsWith('00:00'));
  const start = Date.parse(timed ? `${day}T${time.slice(0, 5)}:00Z` : `${day}T12:00:00Z`);
  if (Number.isNaN(start)) return null;
  const team = (side: 'Home' | 'Away') => {
    const name = text(data[`str${side}Team`]).replace(/ Women$/, '');
    return name ? { id: text(data[`id${side}Team`]) || name, name: TEAMS[name] ?? name, badge: web(data[`str${side}TeamBadge`]) } : null;
  };
  const teams = [team('Home'), team('Away')].filter((t) => t !== null);
  const name = teams.length === 2 ? `${teams[0]!.name} - ${teams[1]!.name}` : league.kind === 'gara' ? raceName(text(data.strEvent)) : null;
  if (!name) return null;
  return {
    id, league: league.id, name, teams: teams.length === 2 ? teams : [], start, timed, stage: league.kind === 'squadre' ? stage(league, Number(data.intRound)) : '',
    venue: text(data.strVenue), followed: false, postponed: text(data.strPostponed) === 'yes' || /^(PST|CANC|postponed|cancelled)$/i.test(text(data.strStatus)),
  };
}

/** Per ogni campionato: quando è stato scaricato, e le partite. */
type Saved = Record<string, { at: number; list: Fixture[] }>;

export class Fixtures {
  #file: string;
  #api: string;
  #pause: number;
  #teams: () => string[];
  #onChange: () => void;
  #saved: Saved;
  #running = false;
  #tried = 0;
  /** Campionato su cui ci si è fermati: la volta dopo va per ultimo, così non blocca gli altri. */
  #stuck = '';

  constructor(file: string, teams: () => string[], onChange: () => void, api = API, pause = PAUSE_MS) {
    this.#file = file;
    this.#teams = teams;
    this.#onChange = onChange;
    this.#api = api;
    this.#pause = pause;
    this.#saved = readJson(file, {}, (v) => isObject(v) && Object.values(v).every((x) => isObject(x) && Array.isArray(x.list)));
  }

  info(now = Date.now()): SportInfo {
    const teams = this.#teams();
    const fixtures = LEAGUES.flatMap((l) => (this.#saved[l.id]?.list ?? [])
      .filter((f) => (f.timed ? f.start + l.hours * HOUR : f.start + 12 * HOUR) > now && f.start < now + DAYS_AHEAD * 24 * HOUR)
      .map((f): Fixture => ({ ...f, followed: f.teams.some((t) => teams.includes(t.id)) })));
    // A parità d'orario resta l'ordine dei campionati.
    fixtures.sort((a, b) => a.start - b.start || Number(b.followed) - Number(a.followed));
    return { leagues: LEAGUES.map(({ id, name, sport, where, note }) => ({ id, name, sport, where, note })), fixtures, teams, known: LEAGUES.every((l) => this.#saved[l.id]), loading: this.#running };
  }

  /** Va chiamato ogni tanto: scarica solo se quello che c'è è vecchio. */
  async refresh(now = Date.now()): Promise<void> {
    const old = LEAGUES.filter((l) => now - (this.#saved[l.id]?.at ?? 0) >= REFRESH_MS)
      .sort((a, b) => Number(a.id === this.#stuck) - Number(b.id === this.#stuck));
    if (this.#running || old.length === 0 || now - this.#tried < RETRY_MS) return;
    this.#running = true;
    this.#tried = now;
    for (const league of old) {
      try {
        this.#saved[league.id] = { at: now, list: await this.#league(league) };
        writeJson(this.#file, this.#saved);
        this.#onChange();
      } catch (error) {
        logUnexpected('sport', error);
        this.#stuck = league.id;
        // Se il servizio ha detto basta, insistere peggiora: si tiene quello che si sapeva e si riprova più tardi.
        break;
      }
    }
    this.#running = false;
    this.#onChange();
  }

  /** Senza internet non si è scaricato nulla: appena torna si può riprovare subito. */
  retryNow(): Promise<void> {
    this.#tried = 0;
    return this.refresh();
  }

  /** Il servizio gratuito dà solo il prossimo evento: da lì si ricava la giornata, che invece arriva intera. */
  async #league(league: Source): Promise<Fixture[]> {
    const [first] = await this.#ask(`eventsnextleague.php?id=${league.id}`);
    if (!isObject(first)) return [];
    const round = Number(first.intRound);
    const season = text(first.strSeason);
    if (!round || !/^[\d-]+$/.test(season)) return [parseFixture(first, league)].filter((f) => f !== null);
    const events: unknown[] = [];
    for (const r of league.next ? [round, round + 1] : [round]) events.push(...await this.#ask(`eventsround.php?id=${league.id}&r=${r}&s=${season}`));
    return events.map((e) => parseFixture(e, league)).filter((f) => f !== null);
  }

  async #ask(path: string): Promise<unknown[]> {
    await new Promise((r) => setTimeout(r, this.#pause));
    const bytes = await download(`${this.#api}/${path}`, 'del calendario', MAX_BYTES, TIMEOUT_MS);
    const data: unknown = JSON.parse(new TextDecoder().decode(bytes));
    const events = isObject(data) ? data.events : null;
    return Array.isArray(events) ? events : [];
  }
}
