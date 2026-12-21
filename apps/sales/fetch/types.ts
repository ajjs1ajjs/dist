export interface SteamGame {
  id: string;
  title: string;
  imageUrl: string;
  originalPrice: number;
  discountPrice: number;
  discountPercent: number;
  currency: string;
  url: string;
  isSpecial: boolean;
  isFree: boolean;
  isPopular: boolean;
  isDlc?: boolean;
  parentAppId?: string;
  reviewPercent?: number;
  reviewCount?: number;
  reviewLabel?: string;
  popularRank?: number;
}

export type PsPlusTier = 'essential' | 'extra';

/** Гра або підписна пропозиція PlayStation 5 (PS Store / PS Plus). */
export interface PlayStationGame {
  id: string;
  title: string;
  imageUrl: string;
  url: string;
  description?: string;
  originalPrice?: number;
  discountPrice?: number;
  discountPercent?: number;
  currency?: string;
  isDeal: boolean;
  isPopular: boolean;
  isPsPlusExclusive?: boolean;
  psPlusTier?: PsPlusTier;
  psPlusMonth?: string;
  popularRank?: number;
}

export interface GamePassGame {
  id: string;
  title: string;
  imageUrl: string;
  url: string;
  description?: string;
  isNew: boolean;
  isPopular: boolean;
  popularRank?: number;
  subscriptionTier: 'pc';
}

export interface GeForceNowGame {
  id: string;
  title: string;
  imageUrl: string;
  url: string;
  stores?: string[];
  isGamePass?: boolean;
  isNewRelease?: boolean;
  addedDate?: string;
  weekLabel?: string;
  postUrl?: string;
  description?: string;
}

export interface NotifiedItem {
  title: string;
  price: number;
  percent: number;
  timestamp: string;
  type:
    | 'free'
    | 'discount'
    | 'popular'
    | 'dlc'
    | 'ps_deal'
    | 'ps_essential'
    | 'ps_extra'
    | 'gp_new'
    | 'gp_popular'
    | 'gfn_new';
}

export interface SourceUpdates {
  steam?: string;
  playstation?: string;
  gamepass?: string;
  geforcenow?: string;
}

export interface PriceObservation {
  date: string;
  price: number;
  currency: string;
}

export interface DealsData {
  lastUpdated: string;
  sourceUpdates?: SourceUpdates;
  priceHistory?: Record<string, PriceObservation[]>;
  steam: SteamGame[];
  /** PlayStation 5: знижки, топи продажів, PS Plus Essential та PS Plus Extra. */
  playstation?: PlayStationGame[];
  /** PC Game Pass (230 грн/міс в Україні): нові та популярні поступлення. */
  gamepass?: GamePassGame[];
  /** GeForce NOW: нові поступлення з щотижневих анонсів GFN Thursday. */
  geforcenow?: GeForceNowGame[];
  notifiedHistory?: Record<string, NotifiedItem>;
}

export type PlatformTab = 'all' | 'steam' | 'playstation' | 'gamepass' | 'geforcenow' | 'wishlist';

export type FilterType =
  | 'all'
  | 'steam_all'
  | 'steam_free'
  | 'steam_specials'
  | 'steam_popular'
  | 'steam_dlc'
  | 'ps_all'
  | 'ps_essential'
  | 'ps_extra'
  | 'ps_deals'
  | 'ps_popular'
  | 'gamepass_all'
  | 'gamepass_new'
  | 'gamepass_popular'
  | 'gfn_all'
  | 'gfn_gamepass'
  | 'wishlist';

export type SortType = 'default' | 'name-asc' | 'name-desc' | 'price-asc' | 'price-desc' | 'discount-desc';
