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
    | 'ps_extra';
}

export interface SourceUpdates {
  steam?: string;
  playstation?: string;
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
  notifiedHistory?: Record<string, NotifiedItem>;
}

export type PlatformTab = 'all' | 'steam' | 'playstation' | 'wishlist';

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
  | 'wishlist';

export type SortType = 'default' | 'name-asc' | 'name-desc' | 'price-asc' | 'price-desc' | 'discount-desc';
