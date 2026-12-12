export interface VolcanoLiveVisualItem {
  id: string;
  station: string;
  sensor?: string | null;
  imageUrl: string;
  caption: string;
  capturedAt: string;
}

export interface VolcanoHelicorderItem {
  id: string;
  station: string;
  scnl?: string | null;
  imageUrl: string;
  fullImageUrl?: string | null;
  capturedAt: string;
}

export interface VolcanoLiveObservation {
  volcanoCode: string;
  visuals: VolcanoLiveVisualItem[];
  helicorders: VolcanoHelicorderItem[];
  fetchedAt: string;
  attribution: string;
}

export interface VolcanoVarReportItem {
  noticeNumber: string;
  date: string;
  author: string | null;
  visualSummary: string;
  climatologySummary: string | null;
  seismicSummary: string[];
  recommendation: string | null;
  photoUrl: string | null;
}

export interface VolcanoVenEventItem {
  id: string;
  volcanoCode: string;
  volcanoName: string;
  localDatetime: string;
  timeZone: string;
  isoDatetime: string;
  activityLevel: string | null;
  visualDescription: string;
  instrumentalDescription: string | null;
  recommendation: string | null;
  photoUrl: string | null;
  reporter: string | null;
}

export interface VolcanoVonaNoticeItem {
  uuid: string;
  noticeNumber: string;
  issuedLocal: string;
  issuedUtc: string;
  volcanoCode: string;
  volcanoName: string;
  colorCode: string;
  previousColorCode: string | null;
  ashSummary: string;
  ashHeightAslMeters: number | null;
  ashMovement: string | null;
  remarks: string | null;
}

export interface VolcanoDetailBundle {
  volcanoCode: string;
  volcanoName: string | null;
  statusSinceDate: string | null;
  statusLabel: string | null;
  latestVen: VolcanoVenEventItem | null;
  latestVona: VolcanoVonaNoticeItem | null;
  recentVars: VolcanoVarReportItem[];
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
