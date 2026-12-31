import assert from 'node:assert/strict';
import { uniqueSocialPosts } from '../src/features/global-feed/ui/socialPostIdentity';

const posts = [{ id: '100', text: 'one' }, { id: '100', text: 'changed' }, { id: '101', text: 'one' }, { id: '', text: 'invalid' }];
assert.deepEqual(uniqueSocialPosts(posts), [posts[0], posts[2]]);
assert.deepEqual(uniqueSocialPosts(posts, 1), [posts[0]]);
console.log('Social post identity deduplication passed');
