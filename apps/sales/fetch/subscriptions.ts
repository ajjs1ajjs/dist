/** New arrivals of the PC Game Pass catalog and of the GeForce NOW library. */
import type { NotifiedItem, SubscriptionGame } from './types';

export type FetchLike = (url: string, options?: RequestInit) => Promise<Response>;

const GAME_PASS = {
  market: 'UA',
  language: 'uk-ua',
  /** BigId of the PC Game Pass subscription. */
  subscription: 'cfq7ttc0kgq8',
  siglRecentlyAdded: '06323672-b8c8-43cc-b0de-32d5a9834749',
  siglAllPc: '609d944c-d395-4c0a-9ea4-e9f39b52c1ad',
  detailsBatchSize: 20,
} as const;

const GFN = {
  endpoint: 'https://api-prod.nvidia.com/services/gfngames/v1/gameList',
  /** NVIDIA's own (EU) service, not a regional partner. */
  country: 'DE',
  pageSize: 750,
  maxPages: 20,
  windowDays: 30,
  maxGames: 48,
} as const;

const IMAGE_PURPOSES = ['TitledHeroArt', 'SuperHeroArt', 'BoxArt', 'Poster'];

const STORE_NAMES: Record<string, string> = {
  STEAM: 'Steam',
  EPIC: 'Epic',
  XBOX: 'Xbox',
  UPLAY: 'Ubisoft',
  GOG: 'GOG',
  BATTLENET: 'Battle.net',
  EA_APP: 'EA',
};

interface CatalogProduct {
  ProductId?: string;
  LocalizedProperties?: {
    ProductTitle?: string;
    Images?: { ImagePurpose?: string; Uri?: string }[];
  }[];
}

interface GfnItem {
  id?: string;
  title?: string;
  images?: { TV_BANNER?: string | null } | null;
  gfn?: { playType?: string | null; minimumMembershipTierLabel?: string | null } | null;
  variants?: { appStore?: string; storeUrl?: string | null; gfn?: { releaseDate?: string | null } | null }[];
}

const httpsUrl = (raw: string | null | undefined): string => {
  try {
    const url = new URL(raw?.startsWith('//') ? `https:${raw}` : (raw ?? ''));
    return url.protocol === 'https:' ? url.toString() : '';
  } catch {
    return '';
  }
};

const slug = (title: string): string =>
  title.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80) || 'game';

export function gamePassProduct(product: CatalogProduct): SubscriptionGame | undefined {
  const id = product.ProductId?.trim().toUpperCase();
  const title = product.LocalizedProperties?.[0]?.ProductTitle?.replace(/\s+/g, ' ').trim().slice(0, 200);
  if (!id || !title) return undefined;
  const images = (product.LocalizedProperties ?? []).flatMap((entry) => entry.Images ?? []);
  const image = IMAGE_PURPOSES
    .map((purpose) => httpsUrl(images.find((entry) => entry.ImagePurpose === purpose)?.Uri))
    .find(Boolean);
  return {
    id,
    title,
    imageUrl: image ? `${image}?w=600` : '',
    url: `https://www.xbox.com/uk-UA/games/store/${slug(title)}/${encodeURIComponent(id)}`,
  };
}

async function siglIds(fetchFn: FetchLike, siglId: string): Promise<string[]> {
  const res = await fetchFn(
    `https://catalog.gamepass.com/sigls/v3?id=${siglId}&language=${GAME_PASS.language}&market=${GAME_PASS.market}` +
    `&platformContext=pc&subscriptionContext=${GAME_PASS.subscription}`,
  );
  const data: unknown = await res.json();
  if (!Array.isArray(data)) return [];
  const ids = data
    .map((entry: { id?: unknown }) => (typeof entry?.id === 'string' ? entry.id.trim().toUpperCase() : ''))
    .filter((id) => /^[A-Z0-9]{8,20}$/.test(id));
  return [...new Set(ids)];
}

export async function fetchGamePassNew(fetchFn: FetchLike): Promise<SubscriptionGame[]> {
  const recent = await siglIds(fetchFn, GAME_PASS.siglRecentlyAdded);
  // The full PC list keeps out titles that only higher tiers include.
  const included = new Set(await siglIds(fetchFn, GAME_PASS.siglAllPc));
  const ids = included.size ? recent.filter((id) => included.has(id)) : recent;
  if (ids.length === 0) throw new Error('PC Game Pass returned no recently added games');

  const byId = new Map<string, SubscriptionGame>();
  for (let i = 0; i < ids.length; i += GAME_PASS.detailsBatchSize) {
    const res = await fetchFn(
      `https://displaycatalog.mp.microsoft.com/v7.0/products?bigIds=${ids.slice(i, i + GAME_PASS.detailsBatchSize).join(',')}` +
      `&market=${GAME_PASS.market}&languages=${GAME_PASS.language},en-us`,
    );
    const data = (await res.json()) as { Products?: CatalogProduct[] };
    for (const product of data.Products ?? []) {
      const game = gamePassProduct(product);
      if (game) byId.set(game.id, game);
    }
  }
  const games = ids.flatMap((id) => byId.get(id) ?? []);
  if (games.length === 0) throw new Error('PC Game Pass product details are empty');
  return games;
}

function storeLink(item: GfnItem): string {
  const variants = item.variants ?? [];
  const preferred = variants.find((v) => v.appStore === 'STEAM' && v.storeUrl) ?? variants.find((v) => v.storeUrl);
  const link = httpsUrl(preferred?.storeUrl);
  if (!link) return 'https://www.nvidia.com/en-eu/geforce-now/games/';
  const url = new URL(link);
  for (const key of [...url.searchParams.keys()]) {
    if (key.startsWith('utm_')) url.searchParams.delete(key);
  }
  return url.toString();
}

/**
 * Games added to GeForce NOW lately that a Performance member streams as
 * "Ready-to-Play": not Install-to-Play and not reserved for Ultimate.
 */
export function selectGfnGames(items: GfnItem[], now: Date): SubscriptionGame[] {
  const today = now.toISOString().slice(0, 10);
  const cutoff = new Date(now.getTime() - GFN.windowDays * 86400000).toISOString().slice(0, 10);
  const games: SubscriptionGame[] = [];
  for (const item of items) {
    const title = item.title?.trim().slice(0, 200);
    if (!item.id || !title) continue;
    if (item.gfn?.playType !== 'READY_TO_PLAY' || item.gfn.minimumMembershipTierLabel === 'Ultimate') continue;
    const addedDate = (item.variants ?? [])
      .flatMap((v) => v.gfn?.releaseDate?.slice(0, 10) ?? [])
      .sort()[0];
    if (!addedDate || addedDate < cutoff || addedDate > today) continue;
    const banner = httpsUrl(item.images?.TV_BANNER);
    const stores = [...new Set((item.variants ?? []).flatMap((v) => STORE_NAMES[v.appStore ?? ''] ?? []))];
    games.push({
      id: item.id,
      title,
      imageUrl: banner ? `${banner};f=webp;w=600` : '',
      url: storeLink(item),
      addedDate,
      ...(stores.length ? { stores } : {}),
    });
  }
  return games
    .sort((a, b) => b.addedDate!.localeCompare(a.addedDate!) || a.title.localeCompare(b.title))
    .slice(0, GFN.maxGames);
}

export async function fetchGeForceNowNew(fetchFn: FetchLike, now: Date): Promise<SubscriptionGame[]> {
  const items: GfnItem[] = [];
  let after = '';
  for (let page = 0; page < GFN.maxPages; page++) {
    const query = `{ apps(country:"${GFN.country}", language:"en_US", first:${GFN.pageSize}, after:${JSON.stringify(after)}) {` +
      ' pageInfo { hasNextPage endCursor }' +
      ' items { id title images { TV_BANNER } gfn { playType minimumMembershipTierLabel }' +
      ' variants { appStore storeUrl gfn { releaseDate } } } } }';
    const res = await fetchFn(GFN.endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: query });
    const body = (await res.json()) as {
      errors?: { message?: string }[];
      data?: { apps?: { items?: GfnItem[]; pageInfo?: { hasNextPage?: boolean; endCursor?: string | null } } };
    };
    const apps = body.data?.apps;
    if (body.errors?.length || !apps?.items) {
      throw new Error(`GeForce NOW catalog error: ${body.errors?.[0]?.message ?? 'no data'}`);
    }
    items.push(...apps.items);
    if (!apps.pageInfo?.hasNextPage || !apps.pageInfo.endCursor) {
      const games = selectGfnGames(items, now);
      if (games.length === 0) throw new Error('GeForce NOW catalog lists no recent additions');
      return games;
    }
    after = apps.pageInfo.endCursor;
  }
  throw new Error('GeForce NOW catalog has more pages than expected');
}

/**
 * Split a service's current list into games to announce and games to remember
 * silently. The first run has no baseline, so it only remembers.
 */
export function planSubscriptionNotifications(
  games: SubscriptionGame[],
  keyPrefix: 'sub_gp_' | 'sub_gfn_',
  history: Record<string, NotifiedItem>,
  queuedKeys: ReadonlySet<string>,
): { fresh: SubscriptionGame[]; seed: SubscriptionGame[] } {
  if (!Object.keys(history).some((key) => key.startsWith(keyPrefix))) return { fresh: [], seed: games };
  return {
    fresh: games.filter((game) => !history[keyPrefix + game.id] && !queuedKeys.has(keyPrefix + game.id)),
    seed: [],
  };
}
