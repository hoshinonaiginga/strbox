// Servizi in abbonamento o gratuiti che si aprono nel browser: dentro Streambox non si può, la loro protezione vuole un browser vero.
import type { Offer, ServiceInfo } from '../shared/protocol.ts';

interface Service {
  id: string;
  name: string;
  /** Nome con cui lo chiama TMDB. I "Channel" sono pacchetti venduti dentro un altro servizio. */
  match: RegExp;
  home: string;
  /** Solo dove l'indirizzo di ricerca è stato verificato; altrove si apre la pagina iniziale. */
  search?: (title: string) => string;
}

export const SERVICES: Service[] = [
  { id: 'netflix', name: 'Netflix', match: /^netflix/i, home: 'https://www.netflix.com/browse', search: (t) => `https://www.netflix.com/search?q=${t}` },
  { id: 'prime', name: 'Prime Video', match: /^(amazon )?prime video/i, home: 'https://www.primevideo.com/', search: (t) => `https://www.primevideo.com/search/ref=atv_nb_sr?phrase=${t}` },
  { id: 'disney', name: 'Disney+', match: /^disney/i, home: 'https://www.disneyplus.com/' },
  { id: 'now', name: 'NOW', match: /^now( tv.*)?$/i, home: 'https://www.nowtv.it/' },
  { id: 'sky', name: 'Sky Go', match: /^sky go/i, home: 'https://skygo.sky.it/' },
  { id: 'dazn', name: 'DAZN', match: /^dazn/i, home: 'https://www.dazn.com/it-IT/home' },
  { id: 'raiplay', name: 'RaiPlay', match: /^rai ?play/i, home: 'https://www.raiplay.it/', search: (t) => `https://www.raiplay.it/ricerca.html?q=${t}` },
  { id: 'infinity', name: 'Mediaset Infinity', match: /^(mediaset )?infinity/i, home: 'https://mediasetinfinity.mediaset.it/' },
  { id: 'max', name: 'HBO Max', match: /^(hbo )?max$/i, home: 'https://play.hbomax.com/' },
  { id: 'apple', name: 'Apple TV', match: /^apple tv/i, home: 'https://tv.apple.com/it', search: (t) => `https://tv.apple.com/it/search?term=${t}` },
  { id: 'paramount', name: 'Paramount+', match: /^paramount( plus|\+)/i, home: 'https://www.paramountplus.com/it/' },
  { id: 'discovery', name: 'discovery+', match: /^discovery ?(\+|plus)/i, home: 'https://www.discoveryplus.com/it' },
  { id: 'timvision', name: 'TIMVISION', match: /^tim ?vision/i, home: 'https://www.timvision.it/' },
];

export const findService = (id: string) => SERVICES.find((s) => s.id === id);
export const serviceNamed = (name: string) => (/channel/i.test(name) ? undefined : SERVICES.find((s) => s.match.test(name)));
/** Solo per le prove: siti finti al posto di quelli veri. */
const FAKE = process.env.STREAMBOX_SITES;
export const serviceUrl = (s: Service, title?: string) => (FAKE ? `${FAKE}/${s.id}` : title && s.search ? s.search(encodeURIComponent(title)) : s.home);
export const serviceList = (mine: string[]): ServiceInfo[] => SERVICES.map(({ id, name }) => ({ id, name, mine: mine.includes(id) }));

const HOW = ['incluso', 'gratis', 'a noleggio'] as const;

/** Un'offerta per servizio, la più conveniente; prima i servizi che si hanno. */
export function mergeOffers(found: { provider: string; how: Offer['how'] }[], mine: string[]): Offer[] {
  const best = new Map<string, Offer>();
  for (const { provider, how } of found) {
    const service = serviceNamed(provider);
    if (!service) continue;
    const known = best.get(service.id);
    if (!known || HOW.indexOf(how) < HOW.indexOf(known.how)) best.set(service.id, { service: service.id, name: service.name, how, mine: mine.includes(service.id) });
  }
  return [...best.values()].sort((a, b) => Number(b.mine) - Number(a.mine) || HOW.indexOf(a.how) - HOW.indexOf(b.how));
}
