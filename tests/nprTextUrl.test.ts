import assert from 'node:assert/strict';
import { nprTextUrlForArticle } from '../src/features/article-reader/server/nprTextUrl';

assert.equal(nprTextUrlForArticle('https://www.npr.org/2026/09/28/nx-s1-5977851/protect-college-sports-act'), 'https://text.npr.org/nx-s1-5977851');
assert.equal(nprTextUrlForArticle('https://www.npr.org/2026/10/19/g-s1-148731/story'),'https://text.npr.org/g-s1-148731');
assert.equal(nprTextUrlForArticle('https://www.npr.org/2024/05/03/1234567890/a-story'), 'https://text.npr.org/1234567890');
for (const value of [
  'https://www.npr.org/2026/10/19/g-s1-148731%2fother/story',
  'https://www.npr.org/2026/10/19/other-s1-148731/story',
  'https://www.npr.org.evil.example/2026/09/28/nx-s1-5977851/a',
  'http://www.npr.org/2026/09/28/nx-s1-5977851/a',
  'https://text.npr.org/nx-s1-5977851',
  'https://www.npr.org/2026/09/28/not-a-story/a',
  'https://www.npr.org/2026/09/28/nx-s1-5977851%2fother/a',
]) assert.equal(nprTextUrlForArticle(value), null);
console.log('NPR official text URL mapping passed');
