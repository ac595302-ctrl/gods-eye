// Immutable field lists shared by legacy search and the X connector adapters.
export const X_TWEET_FIELDS = "attachments,author_id,conversation_id,created_at,entities,lang,public_metrics,referenced_tweets";
export const X_TWEET_EXPANSIONS = "author_id,attachments.media_keys,referenced_tweets.id,referenced_tweets.id.author_id";
export const X_USER_FIELDS = "username,name,profile_image_url,verified,public_metrics";
export const X_MEDIA_FIELDS = "preview_image_url,type,url,alt_text";
