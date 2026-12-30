// Lettura delle liste m3u/m3u8 di canali.
import { createHash } from 'node:crypto';

export interface Channel {
  /** Ricavato dal nome: resta uguale se la lista cambia l'indirizzo del canale, così i preferiti non si perdono. */
  id: string;
  name: string;
  group: string;
  logo: string | null;
  url: string;
  userAgent: string | null;
  referrer: string | null;
}

/**
 * Solo protocolli di rete. mpv ne accetta altri che leggono file del PC o aprono
 * dispositivi: una lista presa da internet non deve poterli usare.
 */
const STREAM = /^(https?|rtsps?|rtmps?|rtp|udp|srt|mmsh?):\/\//i;
const WEB = /^https?:\/\//i;

/** Una playlist HLS è un singolo video, non una lista di canali. */
export const isHlsStream = (text: string) => /^#EXT-X-(STREAM-INF|TARGETDURATION|MEDIA-SEQUENCE)/m.test(text);

function attributes(text: string): Map<string, string> {
  return new Map([...text.matchAll(/([\w-]+)="([^"]*)"/g)].map((m) => [m[1]!.toLowerCase(), m[2]!.trim()]));
}

/** Il nome è dopo la prima virgola fuori dalle virgolette. */
function splitInfo(line: string): { attrs: Map<string, string>; name: string } {
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '"') quoted = !quoted;
    else if (line[i] === ',' && !quoted) return { attrs: attributes(line.slice(0, i)), name: line.slice(i + 1).trim() };
  }
  return { attrs: attributes(line), name: '' };
}

export function parseM3u(text: string, listId: string): Channel[] {
  const channels: Channel[] = [];
  const seen = new Map<string, number>();
  let info: ReturnType<typeof splitInfo> | null = null;
  let group = '';
  let userAgent: string | null = null;
  let referrer: string | null = null;

  for (const raw of text.replace(/^\uFEFF/, '').split(/\r\n|\n|\r/)) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const option = /^#EXTVLCOPT:\s*http-(user-agent|referrer)\s*=\s*(.+)$/i.exec(line);
      if (/^#EXTINF:/i.test(line)) info = splitInfo(line.slice(8));
      else if (/^#EXTGRP:/i.test(line)) group = line.slice(8).trim();
      else if (option?.[1]?.toLowerCase() === 'user-agent') userAgent = option[2]!;
      else if (option) referrer = option[2]!;
      continue;
    }

    // Alcune liste aggiungono le intestazioni dopo l'indirizzo: url|User-Agent=...&Referer=...
    const [url = '', extra = ''] = line.split('|', 2);
    for (const [key, value] of new URLSearchParams(extra)) {
      if (/^user-agent$/i.test(key)) userAgent = value;
      if (/^referr?er$/i.test(key)) referrer = value;
    }

    if (STREAM.test(url)) {
      const name = info?.name || info?.attrs.get('tvg-name') || `Canale ${channels.length + 1}`;
      const copy = seen.get(name) ?? 0;
      seen.set(name, copy + 1);
      const logo = info?.attrs.get('tvg-logo') ?? '';
      channels.push({
        id: `${listId}-${createHash('sha256').update(`${name}\n${copy}`).digest('hex').slice(0, 12)}`,
        name,
        // Alcune liste mettono più gruppi separati da punto e virgola: vale il primo.
        group: (info?.attrs.get('group-title') || group).split(';')[0]!.trim() || 'Altri',
        logo: WEB.test(logo) ? logo : null,
        url,
        userAgent,
        referrer,
      });
    }
    // Il gruppo di #EXTGRP vale invece anche per i canali seguenti.
    info = userAgent = referrer = null;
  }
  return channels;
}
