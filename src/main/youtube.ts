// Indirizzi di YouTube: dalle parole cercate, e dai collegamenti che arrivano dal telefono.
const SITE = process.env.STREAMBOX_YOUTUBE || 'https://www.youtube.com';

export const youtubeSearch = (words: string): string => `${SITE}/results?search_query=${encodeURIComponent(words)}`;
export const youtubeVideo = (id: string): string => `${SITE}/watch?v=${encodeURIComponent(id)}`;

/** Il primo indirizzo web in un testo: le app condividono spesso "Titolo https://...". */
export function linkIn(text: string): string | null {
  const url = /https?:\/\/[^\s<>"]+/i.exec(text)?.[0];
  return url && URL.canParse(url) ? new URL(url).href : null;
}

/** Null se non è di YouTube. I video, in qualunque forma siano condivisi, diventano la pagina normale: è quella che sappiamo comandare. */
export function youtubeLink(link: string): string | null {
  const url = new URL(link);
  const host = url.hostname.replace(/^(www|m)\./, '');
  if (host !== 'youtu.be' && host !== 'youtube.com') return null;
  const parts = url.pathname.split('/').filter(Boolean);
  const id = host === 'youtu.be' ? parts[0] : ['shorts', 'live', 'embed'].includes(parts[0] ?? '') ? parts[1] : url.searchParams.get('v');
  if (!id) return SITE + url.pathname + url.search;
  const extra = ['t', 'list'].flatMap((k) => { const v = url.searchParams.get(k); return v ? [`&${k}=${encodeURIComponent(v)}`] : []; });
  return youtubeVideo(id) + extra.join('');
}
