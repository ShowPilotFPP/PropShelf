// Types shared by the server and the web client.

export type ThemeKey = 'christmas' | 'halloween' | 'patriotic' | 'valentine' | 'night';
export type Shape =
  | 'cane' | 'arch' | 'star' | 'snowflake' | 'megatree' | 'matrix' | 'tree'
  | 'spider' | 'pumpkin' | 'hand' | 'tombstone' | 'bat';
export type Effect = 'chase' | 'twinkle' | 'wave' | 'colorwash';

export interface Holiday {
  id: string;
  name: string;
  accent: string;
  theme: ThemeKey;
  sort: number;
}

export interface SubModel {
  name: string;
  /** Each line is a list of 1-based node numbers, in order. */
  lines: number[][];
}

/** A parsed xLights custom model, in a compact form that is easy to store and send. */
export interface XModel {
  name: string;
  file: string;
  /** Grid width and height (columns and rows). */
  w: number;
  h: number;
  /** Flat [x0, y0, x1, y1, ...] grid positions; index i*2 is node i+1. -1 marks a missing node. */
  xy: number[];
  subs: SubModel[];
  /** Physical size from the file's <dimensions>, in inches, when present. */
  widthIn?: number;
  heightIn?: number;
  /** Width-to-height ratio of one grid cell, from the layout scale in newer exports. */
  cellAspect?: number;
}

export interface Prop {
  id: string;
  holidayId: string;
  name: string;
  vendor: string;
  url: string;
  pixels: number;
  qty: number;
  price: number;
  shape: Shape;
  effect: Effect;
  color: string;
  bought: boolean;
  /** The prop ships with its pixels, so no strands need to be bought for it. */
  pixelsIncluded: boolean;
  /** The store options picked for this prop, e.g. "Black · 36 inch". */
  optionLabel: string;
  notes: string;
  imageUrl: string;
  listedSize: string;
  xmodelName: string;
  model: XModel | null;
  inStock: boolean | null;
  priceCheckedAt: string | null;
  /** Price before the most recent change found by a re-check, if it changed. */
  previousPrice: number | null;
  createdAt: string;
  updatedAt: string;
}

export type PropInput = Omit<Prop, 'id' | 'createdAt' | 'updatedAt' | 'priceCheckedAt' | 'previousPrice'> & { id?: string };

/** Where a looked-up field came from, shown in the UI so the user knows what to double-check. */
export type FieldSource = 'shopify' | 'jsonld' | 'meta' | 'text' | 'xmodel' | 'ai';

/** One choice the store asks for, like "Size" with 36 inch / 46 inch. */
export interface LookupOption {
  /** Key used in LookupVariant.choices (the store's own field name). */
  key: string;
  name: string;
  values: Array<{ value: string; label: string }>;
}

export interface LookupVariant {
  /** Choice labels joined with " · ", in option order, e.g. "Black · 36 inch". */
  title: string;
  price: number | null;
  pixels: number | null;
  /** option key -> chosen value. An empty string means the store accepts any value for that option. */
  choices?: Record<string, string>;
  inStock?: boolean | null;
  imageUrl?: string;
}

export interface LookupResult {
  url: string;
  name?: string;
  vendor?: string;
  price?: number;
  currency?: string;
  pixels?: number;
  imageUrl?: string;
  listedSize?: string;
  inStock?: boolean;
  description?: string;
  /** Choices the buyer has to make on the store page, if any. */
  options: LookupOption[];
  variants: LookupVariant[];
  /** Download links on the page that look like xLights models. */
  xmodelLinks: string[];
  /** Downloads found on the store's separate "xLights models" page, best guesses first. */
  modelCandidates: Array<{ url: string; label: string; product?: string }>;
  /** The store's models page, when one was followed. */
  modelPage?: string;
  /** The model loaded from the first xmodel link that parsed, if any. */
  model?: XModel;
  modelError?: string;
  sources: Partial<Record<'name' | 'vendor' | 'price' | 'pixels' | 'imageUrl' | 'listedSize' | 'inStock' | 'model', FieldSource>>;
  warnings: string[];
}
