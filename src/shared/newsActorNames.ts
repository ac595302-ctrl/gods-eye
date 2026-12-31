/** These public reference IDs identify the curated referent, not article truth.
 * Identity context is required before a source occurrence can use a reference.
 * Sources: wikidata.org/wiki/Q22686, /Q461391, /Q19844712. */
export const newsActorNames: Record<string, {
    qid: string;
    label: string;
    aliases: string[];
    context: RegExp;
}> = {
    // Reference: https://www.wikidata.org/wiki/Q317521. A reference ID is not claim verification.
    'elon-musk': { qid: 'Q317521', label: 'Elon Musk', aliases: ['Elon Musk', 'Elon Reeve Musk', 'Elon R. Musk', 'Elon R Musk', 'Musk'], context: /\b(?:tesla|spacex|xai|neuralink|boring company)\b/i },
    'donald-trump': { qid: 'Q22686', label: 'Donald Trump', aliases: ['Donald Trump', 'Donald J. Trump', 'Donald J Trump', 'Donald John Trump', 'President Trump', 'Trump'], context: /\b(?:president|white house|potus|u\.?s\.? president)\b/i },
    'gavin-newsom': { qid: 'Q461391', label: 'Gavin Newsom', aliases: ['Gavin Newsom', 'Governor Newsom', 'Newsom'], context: /\b(?:california|governor|san francisco)\b/i },
    'luka-doncic': { qid: 'Q19844712', label: 'Luka Dončić', aliases: ['Luka Dončić', 'Luka Doncic', 'Dončić', 'Doncic'], context: /\b(?:basketball|nba|lakers|mavericks|slovenia)\b/i },
};
