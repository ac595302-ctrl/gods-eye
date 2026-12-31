export type IntelSearchResult = {
  title: string;
  url: string;
  description: string;
  source: string;
  query?: string;
  providerId?: string;
  score?: number;
};
