export interface XGatewayPost {
  id: string;
  authorId?: string;
  conversationId?: string;
  text: string;
  url: string;
  author: {
    id?: string;
    username?: string;
    name?: string;
    verified?: boolean;
  };
  createdAt?: string;
  language?: string;
  links: string[];
  media: Array<{ url?: string; previewImageUrl?: string }>;
  references: Array<{ type: string; id: string; authorUsername?: string; text?: string }>;
  publicMetrics?: { likeCount?: number; replyCount?: number; repostCount?: number; quoteCount?: number };
}

export interface XGatewayPostPage {
  posts: XGatewayPost[];
  pagination: { nextCursor?: string; resultCount?: number };
  warnings: string[];
  rateLimit?: { limit?: string; remaining?: string; reset?: string };
}

export interface XGatewayFollowingPage {
  users: Array<{
    id: string;
    username?: string;
    name?: string;
    verified?: boolean;
    publicMetrics?: { followersCount?: number; followingCount?: number; postCount?: number };
  }>;
  pagination: { nextCursor?: string; resultCount?: number };
  warnings: string[];
  rateLimit?: XGatewayPostPage["rateLimit"];
}
