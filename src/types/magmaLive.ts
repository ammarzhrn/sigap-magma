export interface VolcanoLiveVisualItem {
  id: string;
  station: string;
  imageUrl: string;
  caption: string;
  capturedAt: string;
}

export interface VolcanoHelicorderItem {
  id: string;
  station: string;
  imageUrl: string;
  capturedAt: string;
}

export interface VolcanoLiveObservation {
  volcanoCode: string;
  visuals: VolcanoLiveVisualItem[];
  helicorders: VolcanoHelicorderItem[];
  fetchedAt: string;
  attribution: string;
}

export interface MagmaPressReleaseItem {
  id: string;
  title: string;
  category: string;
  summary: string;
  publishedAt: string;
  letterNumber: string | null;
  author: string | null;
  volcanoName: string | null;
  detailUrl: string | null;
  imageUrl: string | null;
}

export interface MagmaPressReleaseFeed {
  items: MagmaPressReleaseItem[];
  fetchedAt: string;
  attribution: string;
}
