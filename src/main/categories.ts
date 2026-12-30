// Categorie di film, serie e sport: lo stesso nome in italiano per tutte le fonti, così si possono unire.

/** Gli add-on danno quasi sempre i nomi in inglese. */
const ITALIAN: Record<string, string> = {
  action: 'Azione', adventure: 'Avventura', 'action & adventure': 'Azione', animation: 'Animazione', biography: 'Biografico', comedy: 'Commedia', crime: 'Crime',
  documentary: 'Documentario', drama: 'Dramma', family: 'Famiglia', fantasy: 'Fantasy', history: 'Storia', horror: 'Horror', kids: 'Bambini', music: 'Musica',
  musical: 'Musical', mystery: 'Mistero', romance: 'Romantico', 'sci-fi': 'Fantascienza', 'science fiction': 'Fantascienza', sport: 'Sport', sports: 'Sport',
  thriller: 'Thriller', war: 'Guerra', western: 'Western', 'reality-tv': 'Reality', reality: 'Reality', 'talk-show': 'Talk show', news: 'Notizie',
  soccer: 'Calcio', basketball: 'Basket', volleyball: 'Pallavolo', cycling: 'Ciclismo', swimming: 'Nuoto', boxing: 'Boxe', motorsport: 'Motori', motorsports: 'Motori', 'motor sports': 'Motori',
};

export function categoryName(genre: string): string {
  const s = genre.trim();
  return ITALIAN[s.toLowerCase()] ?? s.charAt(0).toUpperCase() + s.slice(1);
}

/** In ordine alfabetico e senza doppioni. Alcuni cataloghi usano lo stesso parametro per gli anni, che non sono categorie. */
export const categoryList = (genres: string[]): string[] =>
  [...new Set(genres.map(categoryName))].filter((n) => n && !/^\d{4}$/.test(n)).sort((a, b) => a.localeCompare(b, 'it'));
