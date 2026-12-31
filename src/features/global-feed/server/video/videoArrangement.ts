import type { VideoCategory, VideoItem } from '../../shared/videoFeed';

/** How Watch orders a category's videos (owner, 24 Nov 2026: ALL "keeps sports"; the busiest channels, sports
 * leagues above all, filled the newest-first list). ALL takes one video from each section in turn (World, Finance,
 * Technology, Sports, Cyber), newest first within each. Any category then keeps at most `perChannel` videos of one
 * channel on a page while other channels have videos, moving the rest later, so one channel cannot fill a page.
 * Nothing is dropped. */
const SECTIONS: VideoCategory[] = ['WORLD', 'FINANCE', 'TECHNOLOGY', 'SPORTS', 'CYBERSECURITY'];
const newest = (a: VideoItem, b: VideoItem) => b.publishedAt.localeCompare(a.publishedAt);

export function arrangeVideos(items: VideoItem[], category: string, pageSize = 30, perChannel = 4): VideoItem[] {
  let ordered = [...items].sort(newest);
  if (category === 'ALL') {
    // A video belongs to its first listed section, so it is placed once.
    const queues = SECTIONS.map((section) => ordered.filter((item) => (item.categories[0] || 'WORLD') === section));
    const turns: VideoItem[] = [];
    for (let round = 0; queues.some((queue) => queue.length > round); round += 1) for (const queue of queues) if (queue[round]) turns.push(queue[round]);
    ordered = turns;
  }
  // Pages are filled in order; a channel takes at most `perChannel` places on a page while other channels still have
  // videos to show, and its other videos move to later pages. Every page is full until the videos run out.
  const out: VideoItem[] = [], rest = [...ordered];
  while (rest.length) {
    const page: VideoItem[] = [], counts = new Map<string, number>();
    for (let index = 0; index < rest.length && page.length < pageSize;) {
      const item = rest[index], used = counts.get(item.channel.id) || 0;
      if (used < perChannel) { page.push(item); counts.set(item.channel.id, used + 1); rest.splice(index, 1); } else index += 1;
    }
    // Only over-represented channels are left: they fill the page rather than leave it short.
    while (page.length < pageSize && rest.length) page.push(rest.shift()!);
    out.push(...page);
  }
  return out;
}
