import type { GamePassGame } from './types';
import type { RateLimiter } from './rate-limiter';

export const GAMEPASS_CONFIG = {
  market: 'UA',
  language: 'uk-ua',
  /** BigId підписки PC Game Pass (230 грн/міс в Україні). */
  subscriptionPc: 'cfq7ttc0kgq8',
  /** Sigl-колекції xbox.com: «Нещодавно додані», «Найпопулярніші» та «Усі ігри для ПК». */
  siglNew: '06323672-b8c8-43cc-b0de-32d5a9834749',
  siglPopular: 'a884932a-f02b-40c8-a903-a008c23b1df1',
  siglAllPc: '609d944c-d395-4c0a-9ea4-e9f39b52c1ad',
  detailsBatchSize: 20,
} as const;

const GP_USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36';

export const GAMEPASS_IMAGE_PRIORITY = [
  'TitledHeroArt',
  'SuperHeroArt',
  'FeaturePromotionalSquareArt',
  'BoxArt',
  'Poster',
] as const;

interface GamePassCatalogEntry {
  id?: string;
}

export interface GamePassImage {
  ImagePurpose?: string;
  Uri?: string;
}

export interface GamePassLocalizedProperty {
  Language?: string;
  ProductTitle?: string;
  ProductDescription?: string;
  Images?: GamePassImage[];
}

export interface GamePassProduct {
  ProductId?: string;
  LocalizedProperties?: GamePassLocalizedProperty[];
}

export interface GamePassDetailsResponse {
  Products?: GamePassProduct[];
}

export type FetchLike = (url: string, options?: RequestInit) => Promise<Response>;

/** Protocol-relative URI (`//store-images...`) -> https:// so safeUrl in UI accepts it. */
export function toHttpsUri(uri: string): string {
  const trimmed = uri.trim();
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  return trimmed;
}

export function gamepassProductUrl(id: string, title: string): string {
  const slug =
    title
      .toLowerCase()
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 80) || 'game';
  return `https://www.xbox.com/uk-UA/games/store/${slug}/${encodeURIComponent(id)}`;
}

export function pickGamePassTitle(product: GamePassProduct): string {
  const localized = product.LocalizedProperties ?? [];
  const uk = localized.find(
    (l) => typeof l.Language === 'string' && l.Language.toLowerCase().startsWith('uk'),
  );
  const title = (uk ?? localized[0])?.ProductTitle;
  return typeof title === 'string' ? title.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
}

export function pickGamePassDescription(product: GamePassProduct): string {
  const localized = product.LocalizedProperties ?? [];
  const uk = localized.find(
    (l) => typeof l.Language === 'string' && l.Language.toLowerCase().startsWith('uk'),
  );
  const description = (uk ?? localized[0])?.ProductDescription;
  return typeof description === 'string' ? description.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
}

export function pickGamePassImage(product: GamePassProduct): string {
  const images = (product.LocalizedProperties ?? []).flatMap((l) => l.Images ?? []);
  for (const purpose of GAMEPASS_IMAGE_PRIORITY) {
    const found = images.find(
      (img) => img.ImagePurpose === purpose && typeof img.Uri === 'string' && img.Uri.trim().length > 0,
    );
    if (found?.Uri) return toHttpsUri(found.Uri);
  }
  const any = images.find((img) => typeof img.Uri === 'string' && img.Uri.trim().length > 0);
  return any?.Uri ? toHttpsUri(any.Uri) : '';
}

export function extractSiglProductIds(data: unknown): string[] {
  if (!Array.isArray(data)) return [];
  const ids: string[] = [];
  const seen = new Set<string>();
  for (const entry of data as GamePassCatalogEntry[]) {
    const id = typeof entry?.id === 'string' ? entry.id.trim().toUpperCase() : '';
    if (!/^[A-Z0-9]{8,20}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
  }
  return ids;
}

async function fetchGamePassSiglIds(
  fetchFn: FetchLike,
  limiter: RateLimiter,
  siglId: string,
): Promise<string[]> {
  await limiter.take();
  const url =
    `https://catalog.gamepass.com/sigls/v3?id=${siglId}` +
    `&language=${GAMEPASS_CONFIG.language}&market=${GAMEPASS_CONFIG.market}` +
    `&platformContext=pc&subscriptionContext=${GAMEPASS_CONFIG.subscriptionPc}`;
  const res = await fetchFn(url, {
    headers: { 'User-Agent': GP_USER_AGENT, Accept: 'application/json' },
  });
  return extractSiglProductIds(await res.json());
}

export async function fetchMicrosoftCatalogDetails(
  fetchFn: FetchLike,
  limiter: RateLimiter,
  ids: string[],
): Promise<Map<string, { title: string; description: string; imageUrl: string }>> {
  const details = new Map<string, { title: string; description: string; imageUrl: string }>();
  const uniqueIds = [...new Set(ids.map((id) => id.trim().toUpperCase()).filter((id) => /^[A-Z0-9]{8,20}$/.test(id)))];

  for (let i = 0; i < uniqueIds.length; i += GAMEPASS_CONFIG.detailsBatchSize) {
    const batch = uniqueIds.slice(i, i + GAMEPASS_CONFIG.detailsBatchSize);
    await limiter.take();
    const url =
      `https://displaycatalog.mp.microsoft.com/v7.0/products` +
      `?bigIds=${batch.join(',')}&market=${GAMEPASS_CONFIG.market}&languages=${GAMEPASS_CONFIG.language},en-us`;
    const res = await fetchFn(url, {
      headers: { 'User-Agent': GP_USER_AGENT, Accept: 'application/json' },
    });
    const data = (await res.json()) as GamePassDetailsResponse;
    for (const product of data.Products ?? []) {
      const id = typeof product.ProductId === 'string' ? product.ProductId.trim().toUpperCase() : '';
      if (!id) continue;
      const title = pickGamePassTitle(product);
      if (!title) continue;
      details.set(id, {
        title,
        description: pickGamePassDescription(product),
        imageUrl: pickGamePassImage(product),
      });
    }
  }
  return details;
}

export async function fetchGamePassGames(
  fetchFn: FetchLike,
  limiter: RateLimiter,
): Promise<GamePassGame[]> {
  const [newRes, popRes, allRes] = await Promise.allSettled([
    fetchGamePassSiglIds(fetchFn, limiter, GAMEPASS_CONFIG.siglNew),
    fetchGamePassSiglIds(fetchFn, limiter, GAMEPASS_CONFIG.siglPopular),
    fetchGamePassSiglIds(fetchFn, limiter, GAMEPASS_CONFIG.siglAllPc),
  ]);

  const rawNew = newRes.status === 'fulfilled' ? newRes.value : [];
  const rawPopular = popRes.status === 'fulfilled' ? popRes.value : [];
  if (rawNew.length === 0 && rawPopular.length === 0) {
    throw new Error('All PC Game Pass sub-sources failed');
  }

  // Filter strictly to games included in PC Game Pass (cfq7ttc0kgq8, 230 UAH/month).
  const pcMemberSet = allRes.status === 'fulfilled' && allRes.value.length > 0 ? new Set(allRes.value) : null;
  const newIds = pcMemberSet ? rawNew.filter((id) => pcMemberSet.has(id)) : rawNew;
  const popularIds = pcMemberSet ? rawPopular.filter((id) => pcMemberSet.has(id)) : rawPopular;

  const newSet = new Set(newIds);
  const popularRankMap = new Map<string, number>();
  popularIds.forEach((id, idx) => popularRankMap.set(id, idx + 1));

  const combinedIds = [...new Set([...newIds, ...popularIds])];
  if (combinedIds.length === 0) return [];

  const details = await fetchMicrosoftCatalogDetails(fetchFn, limiter, combinedIds);
  const games: GamePassGame[] = [];

  for (const id of combinedIds) {
    const info = details.get(id);
    if (!info) continue;
    const isNew = newSet.has(id);
    const popularRank = popularRankMap.get(id);
    const isPopular = popularRank !== undefined;

    games.push({
      id,
      title: info.title,
      imageUrl: info.imageUrl,
      url: gamepassProductUrl(id, info.title),
      ...(info.description ? { description: info.description } : {}),
      isNew,
      isPopular,
      ...(popularRank !== undefined ? { popularRank } : {}),
      subscriptionTier: 'pc',
    });
  }

  return games;
}
