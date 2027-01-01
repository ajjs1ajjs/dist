export type SteamPlatform = 'windows' | 'mac' | 'linux';
export type MacSupport = 'apple_silicon' | 'macos';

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
  platforms?: SteamPlatform[];
  macSupport?: MacSupport;
  /** When the collector last asked Steam about Apple Silicon support. */
  macCheckedAt?: string;
}

export type PsPlusTier = 'extra';

/** Гра або підписна пропозиція PlayStation 5 (PS Plus Extra / знижки PS+ / PS Store). */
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

/** A new arrival in a game subscription service (PC Game Pass, GeForce NOW). */
export interface SubscriptionGame {
  id: string;
  title: string;
  imageUrl: string;
  url: string;
  /** Day the game reached the service, when the source says (GeForce NOW). */
  addedDate?: string;
  stores?: string[];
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
    | 'ps_extra'
    | 'sub_gamepass'
    | 'sub_gfn';
}

export interface SourceUpdates {
  steam?: string;
  playstation?: string;
  gamepass?: string;
  geforcenow?: string;
}

export type PlayStationSource = 'deals' | 'top' | 'extra';
export type PlayStationSources = Partial<Record<PlayStationSource, {
  updatedAt: string;
  games: PlayStationGame[];
}>>;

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
  /** PlayStation 5: PS Plus Extra, знижки з PS+ та звичайні знижки PS Store. */
  playstation?: PlayStationGame[];
  playstationSources?: PlayStationSources;
  gamepass?: SubscriptionGame[];
  geforcenow?: SubscriptionGame[];
  notifiedHistory?: Record<string, NotifiedItem>;
}

export type PlatformTab = 'all' | 'steam' | 'playstation' | 'subscriptions' | 'wishlist';
export type SteamOsFilter = 'all' | 'windows' | 'mac' | 'apple_silicon' | 'linux';

export type FilterType =
  | 'all'
  | 'steam_all'
  | 'steam_free'
  | 'steam_specials'
  | 'steam_popular'
  | 'steam_dlc'
  | 'ps_all'
  | 'ps_extra'
  | 'ps_plus_deals'
  | 'ps_deals'
  | 'sub_all'
  | 'sub_gamepass'
  | 'sub_gfn'
  | 'wishlist';

export type SortType = 'default' | 'name-asc' | 'name-desc' | 'price-asc' | 'price-desc' | 'discount-desc' | 'rating-desc';
