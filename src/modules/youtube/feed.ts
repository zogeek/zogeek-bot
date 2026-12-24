import { UserError } from '../../core/errors';

const ORIGIN = 'https://www.youtube.com';
const TIMEOUT_MS = 5_000;
/** La page d'une chaîne pèse environ 2,5 Mo. */
const MAX_BYTES = 8_000_000;
const HOSTS = ['youtube.com', 'www.youtube.com', 'm.youtube.com'];
const CHANNEL_ID = /^UC[\w-]{22}$/;

export interface Video {
  id: string;
  title: string;
  url: string;
  short: boolean;
  publishedAt: Date;
}

export interface Feed {
  title: string;
  /** Les 15 dernières au plus : YouTube n'en donne pas davantage. */
  videos: Video[];
}

export const channelUrl = (youtubeId: string) => `${ORIGIN}/channel/${youtubeId}`;

/** YouTube a répondu, mais pas ce qui était demandé. */
export class YoutubeError extends Error {
  constructor(readonly status: number) {
    super(`Réponse inattendue de YouTube (${status})`);
  }
}

async function download(url: string): Promise<string> {
  const response = await fetch(url, {
    // Sans ce choix, YouTube peut renvoyer sa page sur les cookies à la place de la chaîne.
    headers: { cookie: 'SOCS=CAI' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new YoutubeError(response.status);
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    // Sortir de la boucle ferme aussi la connexion.
    if (size > MAX_BYTES) throw new YoutubeError(response.status);
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/** En une seule passe : « &amp;lt; » est le texte « &lt; », pas « < ». */
function decode(text: string): string {
  return text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (match, dec, hex, name) => {
    if (name) return ENTITIES[String(name)] ?? match;
    const code = dec ? Number(dec) : parseInt(String(hex), 16);
    return code <= 0x10ffff ? String.fromCodePoint(code) : match;
  });
}

const tag = (xml: string, name: string) =>
  decode(new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml)?.[1] ?? '').trim();

/** Lit le flux public d'une chaîne. Une vidéo illisible est ignorée, pas les autres. */
export function parseFeed(xml: string): Feed {
  const [head = '', ...entries] = xml.split('<entry>');
  const title = tag(head, 'title');
  if (!head.includes('<feed') || !title) throw new YoutubeError(200);
  const videos = entries.flatMap((entry) => {
    const id = tag(entry, 'yt:videoId');
    const publishedAt = new Date(tag(entry, 'published'));
    if (!/^[\w-]{5,20}$/.test(id) || Number.isNaN(publishedAt.getTime())) return [];
    const short = entry.includes(`href="${ORIGIN}/shorts/`);
    const url = `${ORIGIN}/${short ? 'shorts/' : 'watch?v='}${id}`;
    return [{ id, title: tag(entry, 'title') || 'Sans titre', url, short, publishedAt }];
  });
  return { title, videos };
}

/** Flux public, sans compte ni clé d'accès. */
export async function readFeed(youtubeId: string): Promise<Feed> {
  return parseFeed(await download(`${ORIGIN}/feeds/videos.xml?channel_id=${youtubeId}`));
}

/** Adresse de la page d'une chaîne, ou son identifiant. Seul youtube.com est accepté. */
export function readAccount(text: string): { youtubeId: string } | { page: string } {
  const wrong = new UserError(
    "Je ne reconnais pas cette chaîne YouTube. Ouvre sa page, puis copie son adresse, par exemple `https://www.youtube.com/@nom`. L'adresse d'une vidéo ne marche pas.",
  );
  const input = text.trim();
  if (CHANNEL_ID.test(input)) return { youtubeId: input };
  let url: URL;
  try {
    url = new URL(
      input.startsWith('@')
        ? `${ORIGIN}/${input}`
        : /^https?:\/\//i.test(input)
          ? input
          : `https://${input}`,
    );
  } catch {
    throw wrong;
  }
  const [first = '', second = ''] = url.pathname.split('/').slice(1);
  if (!HOSTS.includes(url.hostname)) throw wrong;
  if (first === 'channel' && CHANNEL_ID.test(second)) return { youtubeId: second };
  if (first.length > 1 && first.startsWith('@')) return { page: `${ORIGIN}/${first}` };
  if ((first === 'c' || first === 'user') && second) {
    return { page: `${ORIGIN}/${first}/${second}` };
  }
  throw wrong;
}

/** Trouve la chaîne écrite par un membre de l'équipe et lit ses vidéos. */
export async function findChannel(text: string): Promise<Feed & { youtubeId: string }> {
  const account = readAccount(text);
  try {
    let youtubeId = 'youtubeId' in account ? account.youtubeId : undefined;
    if ('page' in account) {
      const html = await download(account.page);
      youtubeId = /<link rel="canonical" href="[^"]*\/channel\/(UC[\w-]{22})"/.exec(html)?.[1];
    }
    if (!youtubeId) throw new YoutubeError(200);
    return { youtubeId, ...(await readFeed(youtubeId)) };
  } catch (error) {
    if (error instanceof YoutubeError && error.status === 404) {
      throw new UserError(
        "YouTube ne trouve pas cette chaîne, ou elle n'a encore rien publié. Vérifie son adresse, puis réessaie dans quelques minutes.",
      );
    }
    throw new UserError(
      'YouTube ne me répond pas correctement en ce moment. Réessaie dans quelques minutes.',
    );
  }
}
