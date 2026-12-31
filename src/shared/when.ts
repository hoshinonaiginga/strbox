// Come si scrivono gli orari, sulla TV e nella fascia sopra il video.

const DAY = 24 * 60 * 60_000;
const clock = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit' });
const weekday = new Intl.DateTimeFormat('it-IT', { weekday: 'long' });
export const time = (ms: number) => clock.format(ms);
const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0);

/** «alle 21:30», «stanotte alle 01:10», «domani alle 08:00», «sabato alle 08:00». */
export function when(ms: number): string {
  // Il giorno che cambia l'ora non dura 24 ore: per questo si arrotonda.
  const days = Math.round((midnight(ms) - midnight(Date.now())) / DAY);
  const night = days === 1 && new Date(ms).getHours() < 5;
  return `${days <= 0 ? '' : night ? 'stanotte ' : days === 1 ? 'domani ' : `${weekday.format(ms)} `}alle ${time(ms)}`;
}

export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
