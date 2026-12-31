import {
  arraySchema,
  booleanSchema,
  numberSchema,
  objectSchema,
  optionalSchema,
  SchemaValidationError,
  stringSchema,
  type RuntimeSchema,
} from '../../schema';
import type { ConnectorDriver, ConnectorOperation, OperationContext } from '../../types';
import type {
  RedditComment,
  RedditCommentsInput,
  RedditCommentsResult,
  RedditHomeSort,
  RedditListingInput,
  RedditListingPage,
  RedditPost,
  RedditProfile,
  RedditSavedItem,
  RedditSearchInput,
  RedditSearchSort,
  RedditSubredditInput,
  RedditSubscription,
  RedditTimeRange,
  RedditProvider,
} from '../../redditProvider';

const MAX_LISTING = 100;
const MAX_COMMENTS = 200;
const MAX_COMMENT_DEPTH = 6;
const MAX_TEXT = 20_000;
const MAX_COMMENT_TEXT = 8_000;

const optionalString = (maxLength: number) => optionalSchema(stringSchema({ maxLength }));
const nonnegativeInteger = numberSchema({ integer: true, min: 0, max: Number.MAX_SAFE_INTEGER });
const signedSafeInteger = numberSchema({ integer: true, min: Number.MIN_SAFE_INTEGER, max: Number.MAX_SAFE_INTEGER });

function enumSchema<const T extends string>(values: readonly T[]): RuntimeSchema<T> {
  return {
    parse(value, path = '$') {
      if (typeof value !== 'string' || !values.includes(value as T)) {
        throw new SchemaValidationError(path, `must be one of ${values.join(', ')}.`);
      }
      return value as T;
    },
  };
}

function nullableCounterSchema(max = Number.MAX_SAFE_INTEGER): RuntimeSchema<number | null> {
  return {
    parse(value, path = '$') {
      return value === null ? null : Math.floor(numberSchema({ min: 0, max }).parse(value, path));
    },
  };
}

const rateLimitSchema = objectSchema({
  used: nullableCounterSchema(),
  remaining: nullableCounterSchema(),
  resetAfterSeconds: nullableCounterSchema(86_400),
});

const postSchema = objectSchema({
  id: stringSchema({ minLength: 1, maxLength: 32 }),
  fullname: stringSchema({ minLength: 4, maxLength: 40 }),
  title: stringSchema({ minLength: 1, maxLength: 500 }),
  text: stringSchema({ maxLength: MAX_TEXT }),
  textTruncated: booleanSchema(),
  authorName: optionalString(64),
  subreddit: optionalString(50),
  sourceUrl: stringSchema({ minLength: 1, maxLength: 2_048 }),
  externalUrl: optionalString(2_048),
  createdAt: optionalString(40),
  score: optionalSchema(signedSafeInteger),
  commentCount: optionalSchema(nonnegativeInteger),
  thumbnailUrl: optionalString(2_048),
  isNsfw: optionalSchema(booleanSchema()),
  previewUrl: optionalString(2_048),
  videoHlsUrl: optionalString(2_048),
  videoMp4Url: optionalString(2_048),
  videoDurationSeconds: optionalSchema(nonnegativeInteger),
  videoHasAudio: optionalSchema(booleanSchema()),
});

const trueSchema: RuntimeSchema<true> = {
  parse(value, path = '$') {
    if (value !== true) throw new SchemaValidationError(path, 'must be true when present.');
    return true;
  },
};

let commentSchema: RuntimeSchema<RedditComment>;
const commentArraySchema = arraySchema({
  parse(value: unknown, path = '$') { return commentSchema.parse(value, path); },
} as RuntimeSchema<RedditComment>, { maxItems: MAX_COMMENTS });
commentSchema = objectSchema({
  id: stringSchema({ minLength: 1, maxLength: 32 }),
  fullname: stringSchema({ minLength: 4, maxLength: 40 }),
  text: stringSchema({ maxLength: MAX_COMMENT_TEXT }),
  textTruncated: booleanSchema(),
  authorName: optionalString(64),
  subreddit: optionalString(50),
  sourceUrl: stringSchema({ minLength: 1, maxLength: 2_048 }),
  createdAt: optionalString(40),
  score: optionalSchema(signedSafeInteger),
  replies: commentArraySchema,
  repliesTruncated: optionalSchema(trueSchema),
}) as RuntimeSchema<RedditComment>;

const subscriptionSchema = objectSchema({
  id: stringSchema({ minLength: 1, maxLength: 64 }),
  name: stringSchema({ minLength: 1, maxLength: 50 }),
  title: optionalString(200),
  description: optionalString(2_000),
  sourceUrl: stringSchema({ minLength: 1, maxLength: 2_048 }),
  createdAt: optionalString(40),
  subscribers: optionalSchema(nonnegativeInteger),
  iconUrl: optionalString(2_048),
});

const paginationCursor: RuntimeSchema<string> = {
  parse(value, path = '$') {
    if (typeof value !== 'string' || value.length > 64 || !/^t[1-6]_[a-z0-9]{1,48}$/i.test(value)) {
      throw new SchemaValidationError(path, 'must be a bounded Reddit listing cursor.');
    }
    return value;
  },
};
const paginationSchema = objectSchema({ nextCursor: optionalSchema(paginationCursor) });

function listingOutputSchema<T>(item: RuntimeSchema<T>): RuntimeSchema<RedditListingPage<T>> {
  return objectSchema({
    items: arraySchema(item, { maxItems: MAX_LISTING }),
    pagination: paginationSchema,
    rateLimit: rateLimitSchema,
  }) as RuntimeSchema<RedditListingPage<T>>;
}

const nullablePostSchema: RuntimeSchema<RedditPost | null> = {
  parse(value, path = '$') { return value === null ? null : postSchema.parse(value, path) as RedditPost; },
};
const commentsOutputSchema = objectSchema({
  post: nullablePostSchema,
  comments: arraySchema({ parse(value: unknown, path = '$') { return commentSchema.parse(value, path); } } as RuntimeSchema<RedditComment>, { maxItems: MAX_COMMENTS }),
  truncated: booleanSchema(),
  rateLimit: rateLimitSchema,
}) as RuntimeSchema<RedditCommentsResult>;

const profileOutputSchema = objectSchema({
  id: stringSchema({ minLength: 1, maxLength: 64 }),
  username: stringSchema({ minLength: 1, maxLength: 64 }),
  sourceUrl: stringSchema({ minLength: 1, maxLength: 2_048 }),
  createdAt: optionalString(40),
  avatarUrl: optionalString(2_048),
  linkKarma: optionalSchema(nonnegativeInteger),
  commentKarma: optionalSchema(nonnegativeInteger),
  rateLimit: rateLimitSchema,
}) as RuntimeSchema<RedditProfile>;

const savedItemSchema: RuntimeSchema<RedditSavedItem> = {
  parse(value, path = '$') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new SchemaValidationError(path, 'must be a Reddit saved item.');
    }
    const kind = (value as Record<string, unknown>).kind;
    if (kind === 'post') return objectSchema({ kind: enumSchema(['post'] as const), post: postSchema }).parse(value, path) as RedditSavedItem;
    if (kind === 'comment') return objectSchema({ kind: enumSchema(['comment'] as const), comment: commentSchema }).parse(value, path) as RedditSavedItem;
    throw new SchemaValidationError(`${path}.kind`, 'must be post or comment.');
  },
};

type ListingInput = RedditListingInput;
type HomeInput = RedditListingInput & { sort?: RedditHomeSort; time?: RedditTimeRange };
type SubredditInput = RedditSubredditInput;
type SearchInput = RedditSearchInput;
type CommentsInput = RedditCommentsInput;
type EmptyInput = Record<string, never>;

const cursorInputSchema: RuntimeSchema<string> = {
  parse(value, path = '$') {
    if (typeof value !== 'string' || value.length > 64 || !/^t[1-6]_[a-z0-9]{1,48}$/i.test(value)) {
      throw new SchemaValidationError(path, 'must be a bounded Reddit pagination cursor.');
    }
    return value;
  },
};
const listingInputShape = {
  limit: optionalSchema(numberSchema({ integer: true, min: 1, max: MAX_LISTING })),
  after: optionalSchema(cursorInputSchema),
};
const listingInputSchema = objectSchema(listingInputShape) as RuntimeSchema<ListingInput>;
const homeInputSchema = objectSchema({
  ...listingInputShape,
  sort: optionalSchema(enumSchema(['best', 'hot', 'new', 'rising', 'top', 'controversial'] as const)),
  time: optionalSchema(enumSchema(['hour', 'day', 'week', 'month', 'year', 'all'] as const)),
}) as RuntimeSchema<HomeInput>;
const subredditInputSchema = objectSchema({
  ...listingInputShape,
  subreddit: stringSchema({ minLength: 1, maxLength: 50 }),
  sort: optionalSchema(enumSchema(['best', 'hot', 'new', 'rising', 'top', 'controversial'] as const)),
  time: optionalSchema(enumSchema(['hour', 'day', 'week', 'month', 'year', 'all'] as const)),
}) as RuntimeSchema<SubredditInput>;
const searchInputSchema = objectSchema({
  ...listingInputShape,
  query: stringSchema({ minLength: 1, maxLength: 256 }),
  subreddit: optionalString(50),
  sort: optionalSchema(enumSchema(['relevance', 'hot', 'top', 'new', 'comments'] as const)),
  time: optionalSchema(enumSchema(['hour', 'day', 'week', 'month', 'year', 'all'] as const)),
}) as RuntimeSchema<SearchInput>;
const commentsInputSchema = objectSchema({
  postId: stringSchema({ minLength: 1, maxLength: 35 }),
  subreddit: optionalString(50),
  limit: optionalSchema(numberSchema({ integer: true, min: 1, max: MAX_LISTING })),
  maxComments: optionalSchema(numberSchema({ integer: true, min: 1, max: MAX_COMMENTS })),
  maxDepth: optionalSchema(numberSchema({ integer: true, min: 1, max: MAX_COMMENT_DEPTH })),
}) as RuntimeSchema<CommentsInput>;
const emptyInputSchema: RuntimeSchema<EmptyInput> = {
  parse(value, path = '$') { return objectSchema({}).parse(value, path) as EmptyInput; },
};

type AgentPost = {
  id: string; title: string; text: string; textTruncated: boolean; sourceUrl: string;
  authorName?: string; subreddit?: string; createdAt?: string; score?: number;
};
type AgentComment = { id: string; text: string; textTruncated: boolean; sourceUrl: string; replies: Array<{ id: string; text: string; textTruncated: boolean; sourceUrl: string }> };
type AgentListing<T> = { items: T[]; pagination: { nextCursor?: string } };

function agentPost(post: RedditPost): AgentPost {
  return {
    id: post.id,
    title: post.title.slice(0, 300),
    text: post.text.slice(0, 500),
    textTruncated: post.textTruncated || post.text.length > 500,
    sourceUrl: post.sourceUrl,
    ...(post.authorName ? { authorName: post.authorName } : {}),
    ...(post.subreddit ? { subreddit: post.subreddit } : {}),
    ...(post.createdAt ? { createdAt: post.createdAt } : {}),
    ...(post.score === undefined ? {} : { score: post.score }),
  };
}

function agentComment(comment: RedditComment): AgentComment {
  const compact = (value: RedditComment) => ({
    id: value.id,
    text: value.text.slice(0, 250),
    textTruncated: value.textTruncated || value.text.length > 250,
    sourceUrl: value.sourceUrl,
  });
  return {
    ...compact(comment),
    replies: comment.replies.slice(0, 2).map(compact),
  };
}

const agentPostSchema = objectSchema({
  id: stringSchema({ minLength: 1, maxLength: 32 }),
  title: stringSchema({ maxLength: 300 }),
  text: stringSchema({ maxLength: 500 }),
  textTruncated: booleanSchema(),
  sourceUrl: stringSchema({ minLength: 1, maxLength: 2_048 }),
  authorName: optionalString(64),
  subreddit: optionalString(50),
  createdAt: optionalString(40),
  score: optionalSchema(signedSafeInteger),
});
const agentPaginationSchema = objectSchema({ nextCursor: optionalSchema(paginationCursor) });
function agentListingSchema<T>(item: RuntimeSchema<T>, maxItems: number): RuntimeSchema<AgentListing<T>> {
  return objectSchema({ items: arraySchema(item, { maxItems }), pagination: agentPaginationSchema }) as RuntimeSchema<AgentListing<T>>;
}
const agentProfileSchema = objectSchema({
  username: stringSchema({ minLength: 1, maxLength: 64 }),
  sourceUrl: stringSchema({ minLength: 1, maxLength: 2_048 }),
  createdAt: optionalString(40),
});
const agentCommentSchema = objectSchema({
  id: stringSchema({ minLength: 1, maxLength: 32 }),
  text: stringSchema({ maxLength: 250 }),
  textTruncated: booleanSchema(),
  sourceUrl: stringSchema({ minLength: 1, maxLength: 2_048 }),
  replies: arraySchema(objectSchema({
    id: stringSchema({ minLength: 1, maxLength: 32 }),
    text: stringSchema({ maxLength: 250 }),
    textTruncated: booleanSchema(),
    sourceUrl: stringSchema({ minLength: 1, maxLength: 2_048 }),
  }), { maxItems: 2 }),
});
const agentSubscriptionSchema = objectSchema({
  id: stringSchema({ minLength: 1, maxLength: 64 }),
  name: stringSchema({ minLength: 1, maxLength: 50 }),
  title: optionalString(200),
  description: optionalString(200),
  sourceUrl: stringSchema({ minLength: 1, maxLength: 2_048 }),
  subscribers: optionalSchema(nonnegativeInteger),
});
const agentSavedSchema: RuntimeSchema<unknown> = {
  parse(value, path = '$') {
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SchemaValidationError(path, 'must be a saved item.');
    const row = value as Record<string, unknown>;
    if (row.kind === 'post') return objectSchema({ kind: enumSchema(['post'] as const), post: agentPostSchema }).parse(value, path);
    if (row.kind === 'comment') return objectSchema({ kind: enumSchema(['comment'] as const), comment: agentCommentSchema }).parse(value, path);
    throw new SchemaValidationError(`${path}.kind`, 'must be post or comment.');
  },
};

export type RedditProviderFactory = () => RedditProvider;

/** Gateway driver exposing only bounded GET operations from the existing Reddit adapter. */
export class RedditConnectorDriver implements ConnectorDriver {
  readonly id = 'reddit';
  readonly capabilities = [
    { id: 'reddit.profile', connectorId: 'reddit', requiredScopes: ['identity'] },
    { id: 'reddit.read', connectorId: 'reddit', requiredScopes: ['read'] },
    { id: 'reddit.subscriptions', connectorId: 'reddit', requiredScopes: ['mysubreddits'] },
    { id: 'reddit.saved', connectorId: 'reddit', requiredScopes: ['history'] },
  ] as const;
  readonly operations: readonly ConnectorOperation<any, any>[];

  constructor(private readonly provider: RedditProviderFactory) {
    const profile: ConnectorOperation<EmptyInput, RedditProfile> = {
      id: 'reddit.profile', connectorId: this.id, capabilityId: 'reddit.profile', kind: 'read', approval: 'none',
      title: 'Read Reddit profile', input: emptyInputSchema, output: profileOutputSchema,
      agentOutput: agentProfileSchema,
      projectAgentOutput: (output) => ({ username: output.username, sourceUrl: output.sourceUrl, ...(output.createdAt ? { createdAt: output.createdAt } : {}) }),
      run: (_input, context) => this.provider().profile(context),
    };
    const home: ConnectorOperation<HomeInput, RedditListingPage<RedditPost>> = {
      id: 'reddit.home', connectorId: this.id, capabilityId: 'reddit.read', kind: 'read', approval: 'none',
      title: 'Read Reddit home feed', input: homeInputSchema, output: listingOutputSchema(postSchema),
      agentOutput: agentListingSchema(agentPostSchema, 10),
      projectAgentOutput: (output) => ({ items: output.items.slice(0, 10).map(agentPost), pagination: output.pagination }),
      run: (input, context) => this.provider().home(context, input),
    };
    const subreddit: ConnectorOperation<SubredditInput, RedditListingPage<RedditPost>> = {
      id: 'reddit.subreddit', connectorId: this.id, capabilityId: 'reddit.read', kind: 'read', approval: 'none',
      title: 'Read Reddit community', input: subredditInputSchema, output: listingOutputSchema(postSchema),
      agentOutput: agentListingSchema(agentPostSchema, 10),
      projectAgentOutput: (output) => ({ items: output.items.slice(0, 10).map(agentPost), pagination: output.pagination }),
      run: (input, context) => this.provider().subreddit(context, input),
    };
    const search: ConnectorOperation<SearchInput, RedditListingPage<RedditPost>> = {
      id: 'reddit.search', connectorId: this.id, capabilityId: 'reddit.read', kind: 'read', approval: 'none',
      title: 'Search Reddit', input: searchInputSchema, output: listingOutputSchema(postSchema),
      agentOutput: agentListingSchema(agentPostSchema, 10),
      projectAgentOutput: (output) => ({ items: output.items.slice(0, 10).map(agentPost), pagination: output.pagination }),
      run: (input, context) => this.provider().search(context, input),
    };
    const comments: ConnectorOperation<CommentsInput, RedditCommentsResult> = {
      id: 'reddit.comments', connectorId: this.id, capabilityId: 'reddit.read', kind: 'read', approval: 'none',
      title: 'Read Reddit comments', input: commentsInputSchema, output: commentsOutputSchema,
      agentOutput: objectSchema({
        post: { parse(value: unknown, path = '$') { return value === null ? null : agentPostSchema.parse(value, path); } } as RuntimeSchema<AgentPost | null>,
        comments: arraySchema(agentCommentSchema, { maxItems: 5 }),
        truncated: booleanSchema(),
      }),
      projectAgentOutput: (output) => ({
        post: output.post ? agentPost(output.post) : null,
        comments: output.comments.slice(0, 5).map(agentComment),
        truncated: output.truncated || output.comments.length > 5,
      }),
      run: (input, context) => this.provider().comments(context, input),
    };
    const subscriptions: ConnectorOperation<ListingInput, RedditListingPage<RedditSubscription>> = {
      id: 'reddit.subscriptions', connectorId: this.id, capabilityId: 'reddit.subscriptions', kind: 'read', approval: 'none',
      title: 'Read Reddit subscriptions', input: listingInputSchema, output: listingOutputSchema(subscriptionSchema),
      agentOutput: agentListingSchema(agentSubscriptionSchema, 20),
      projectAgentOutput: (output) => ({
        items: output.items.slice(0, 20).map((item) => ({
          id: item.id, name: item.name, ...(item.title ? { title: item.title } : {}),
          ...(item.description ? { description: item.description.slice(0, 200) } : {}),
          sourceUrl: item.sourceUrl, ...(item.subscribers === undefined ? {} : { subscribers: item.subscribers }),
        })),
        pagination: output.pagination,
      }),
      run: (input, context) => this.provider().subscriptions(context, input),
    };
    const saved: ConnectorOperation<ListingInput, RedditListingPage<RedditSavedItem>> = {
      id: 'reddit.saved', connectorId: this.id, capabilityId: 'reddit.saved', kind: 'read', approval: 'none',
      title: 'Read Reddit saved items', input: listingInputSchema, output: listingOutputSchema(savedItemSchema),
      agentOutput: agentListingSchema(agentSavedSchema, 10),
      projectAgentOutput: (output) => ({
        items: output.items.slice(0, 10).map((item) => item.kind === 'post'
          ? { kind: 'post', post: agentPost(item.post) }
          : { kind: 'comment', comment: agentComment(item.comment) }),
        pagination: output.pagination,
      }),
      run: (input, context) => this.provider().saved(context, input),
    };
    this.operations = [profile, home, subreddit, search, comments, subscriptions, saved];
  }
}
