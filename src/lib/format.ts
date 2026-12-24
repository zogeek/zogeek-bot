/** Durée lisible, arrondie à la seconde supérieure : « 2h 5m 3s ». */
export function formatDuration(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const parts = [
    [Math.floor(total / 86_400), 'j'],
    [Math.floor((total % 86_400) / 3600), 'h'],
    [Math.floor((total % 3600) / 60), 'm'],
    [total % 60, 's'],
  ] as const;
  return (
    parts
      .filter(([value]) => value > 0)
      .map(([value, unit]) => `${value}${unit}`)
      .join(' ') || '0s'
  );
}

/** « dans 1j 12h » en texte simple, là où Discord n'affiche pas ses dates (listes proposées). */
export function formatDelay(date: Date, now = new Date()): string {
  const minutes = Math.ceil((date.getTime() - now.getTime()) / 60_000);
  return minutes > 0 ? `dans ${formatDuration(minutes * 60_000)}` : 'maintenant';
}

const dateFormat = new Intl.DateTimeFormat('fr-FR', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Europe/Paris',
});

/** « 24 déc. 2026, 10:30 », à l'heure de Paris. Dans un message, préférer `time` de discord.js. */
export function formatDateTime(date: Date): string {
  return dateFormat.format(date);
}

const numberFormat = new Intl.NumberFormat('fr-FR');

export function formatNumber(value: number): string {
  return numberFormat.format(value);
}

export function formatCoins(amount: number): string {
  return plural(amount, 'coin');
}

/** « 1 rôle », « 3 rôles ». En français, zéro est au singulier. */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${formatNumber(count)} ${Math.abs(count) < 2 ? one : many}`;
}

/** Garde le début du texte, sans couper un emoji en deux : il deviendrait un caractère invalide. */
export function cut(text: string, max: number): string {
  return text.slice(0, max).replace(/[\uD800-\uDBFF]$/, '');
}

/** Coupe un texte trop long en le montrant : « Un long tex… ». */
export function truncate(text: string, max: number): string {
  return text.length > max ? `${cut(text, max - 1).trimEnd()}…` : text;
}

/**
 * Pour un texte de membre placé dans une liste : ses lignes suivantes s'affichent en citation, et ne
 * peuvent pas imiter la ligne d'un autre.
 */
export function quoteNextLines(text: string): string {
  return text.trim().replace(/\s*[\r\n\u2028\u2029]\s*/g, '\n> ');
}

const MEDALS = ['🥇', '🥈', '🥉'];

/** Place dans un classement, à partir de 0 : une médaille, puis « **4.** ». */
export function rankLabel(index: number): string {
  return MEDALS[index] ?? `**${index + 1}.**`;
}

/**
 * Empêche « [texte](adresse) » de cacher une adresse sous un autre texte, au nom du bot.
 * `escapeMaskedLink` de discord.js ne suffit pas : une barre oblique déjà présente annule la sienne.
 */
export function noMaskedLinks(text: string): string {
  return text.replaceAll('](', ']\u200b(');
}
