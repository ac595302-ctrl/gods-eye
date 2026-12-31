import type { Article } from '../../../../store/useNewsStore';
import type { RawKnowledgeExtractionPacket, ReaderKnowledgeEntityType } from '../../../../types/readerKnowledge';
import { normalizeKnowledgeExtractionPacket } from '../../../article-reader/runtime/readerKnowledgePacket';
import {
  articleTopicKnowledgeAssignments,
  articleTopicEvidenceConfidence,
  articleTopicEvidenceForAssignment,
  normalizeArticleTopicResult,
} from '../canonical-news/canonicalArticleTopics';
import { isRatedBias, isRatedFactuality } from './newsSourceCatalog';
import { sentencesWithin } from '../../../../shared/wordLines';

const PROVISIONAL_ENTITY_STOP = /^(?:Breaking|Exclusive|Latest|Live|News|Report|Reports|Says|Update|Updates|Watch|World|Former|Top|Best|New|First|Second|Final|Team|Government|Officials?|Authorities|Sources?)$/i;
const PROVISIONAL_LEADING_DESCRIPTOR = /^(?:Former|Top|Best|Latest|New|First|Second|Final|Leading|Local|National|International|Major|Senior|Junior|Watch)\b/i;
const PROVISIONAL_ORGANIZATION_SUFFIX = /\b(?:Inc|Corp|Corporation|Company|Group|Agency|Ministry|Department|Council|Bank|University|Foundation|Committee|Association|Authority|Commission|Administration|Court|Police|Airlines?|Media|Network|Party|Club|Team)\.?$/i;

function countSurface(text: string, surface: string) {
  const escaped = surface.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return (text.match(new RegExp(`\\b${escaped}\\b`, 'giu')) || []).length;
}

function provisionalEntityType(surface: string): ReaderKnowledgeEntityType {
  if (PROVISIONAL_ORGANIZATION_SUFFIX.test(surface)) return 'organization';
  // A headline cannot safely distinguish a person, place, brand, or
  // institution. Full-text Reader enrichment can promote this mention after
  // evidence-backed extraction.
  return 'other';
}

/**
 * Produces intentionally conservative snippet-level observations. These are
 * source-scoped mentions, not canonical identity matches or causal findings;
 * Secure Reader can enrich the same URL-backed event later without changing
 * the source/event identity.
 */
export function buildProvisionalNewsKnowledge(article: Article) {
  const title = compact(article.originalTitle || article.title, 500);
  const body = compact(article.originalContentSnippet || article.contentSnippet, 1_500);
  const combined = `${title}\n${body}`;
  const publisher = compact(article.source || article.provider || '', 200);
  const articleTopics = normalizeArticleTopicResult(article.articleTopics, { title, snippet: body });
  const knowledgeTopics = articleTopicKnowledgeAssignments(articleTopics);
  const topicClassifierEvidence = (assignment: (typeof knowledgeTopics)[number]) => {
    const evidence = articleTopicEvidenceForAssignment(articleTopics, assignment)[0];
    return evidence ? { field: evidence.field, text: evidence.text } : undefined;
  };
  const candidatePattern = /\b(?:[\p{Lu}][\p{L}\p{M}'’.-]{2,}|[A-Z][A-Z0-9.-]{1,})(?:\s+(?:[\p{Lu}][\p{L}\p{M}'’.-]{2,}|[A-Z][A-Z0-9.-]{1,})){0,3}\b/gu;
  const candidateNames = Array.from(new Set((combined.match(candidatePattern) || [])
    .map((value) => value.trim())
    .filter((value) => !PROVISIONAL_ENTITY_STOP.test(value))
    .filter((value) => !PROVISIONAL_LEADING_DESCRIPTOR.test(value))
    .filter((value) => !/(?:'s|’s)\b/iu.test(value))
    .filter((value) => value.toLocaleLowerCase('en-US') !== publisher.toLocaleLowerCase('en-US'))
    .filter((value) => {
      const repeated = countSurface(combined, value) > 1;
      const acronym = /^[A-Z][A-Z0-9.-]{1,9}$/.test(value);
      return repeated || acronym || PROVISIONAL_ORGANIZATION_SUFFIX.test(value);
    })))
    .sort((left, right) => right.length - left.length)
    .slice(0, 8);

  const raw: RawKnowledgeExtractionPacket = {
    synopsis: body || title,
    classifiers: [
      ...knowledgeTopics.map((assignment) => ({
        dimension: 'article_topic',
        value: assignment.slug,
        id: assignment.id,
        slug: assignment.slug,
        confidence: articleTopicEvidenceConfidence(assignment),
        evidence: topicClassifierEvidence(assignment),
      })),
      ...(article.tags || []).slice(0, 8).map((value) => ({ dimension: 'feed_scope', value, confidence: 0.72 })),
      ...(article.language ? [{ dimension: 'language', value: article.language, confidence: article.languageConfidence ?? 0.8 }] : []),
      ...(article.translatedFrom ? [{ dimension: 'original_language', value: article.translatedFrom, confidence: 0.95 }] : []),
      ...(article.sourceProfile?.country ? [{ dimension: 'source_country', value: article.sourceProfile.country, confidence: 0.95 }] : []),
      ...(isRatedBias(article.biasRating) ? [{
        dimension: 'source_bias',
        value: article.biasRating,
        confidence: article.sourceRatingConfidence ?? 0.8,
      }] : [{ dimension: 'source_rating_status', value: 'unrated', confidence: 1 }]),
      ...(isRatedFactuality(article.factualityRating) ? [{
        dimension: 'source_factuality',
        value: article.factualityRating,
        confidence: article.sourceRatingConfidence ?? 0.8,
      }] : []),
      ...(article.provider ? [{ dimension: 'ingestion_provider', value: article.provider, confidence: 1 }] : []),
      ...(article.coverageClusterId ? [{ dimension: 'coverage_cluster', value: article.coverageClusterId, confidence: 0.82 }] : []),
    ].slice(0, 20),
    evidence: [
      { localRef: 'headline', quote: title, sourceField: 'title', supports: ['event'] },
      ...(body ? [{ localRef: 'snippet', quote: body, sourceField: 'body' as const, supports: ['event'] }] : []),
      ...candidateNames.map((name, index) => ({
        localRef: `mention-evidence-${index}`,
        quote: name,
        sourceField: title.includes(name) ? 'title' as const : 'body' as const,
        supports: [`entity-${index}`],
      })),
    ],
    entities: candidateNames.map((name, index) => ({
      localRef: `entity-${index}`,
      name,
      type: provisionalEntityType(name),
      role: 'Unresolved participant mention in feed headline or snippet',
      aliases: [],
      identifiers: [],
      classifiers: [],
      confidence: title.includes(name) ? 0.58 : 0.48,
      evidenceRefs: [`mention-evidence-${index}`],
    })),
    events: [{
      localRef: 'event',
      label: title,
      time: article.pubDate || 'unknown',
      status: 'reported',
      description: body,
      participantRefs: candidateNames.map((_name, index) => ({
        entityRef: `entity-${index}`,
        role: 'mentioned participant; semantic role unresolved',
      })),
      locationRefs: [],
      classifiers: [],
      confidence: 0.72,
      evidenceRefs: body ? ['headline', 'snippet'] : ['headline'],
    }],
    connections: candidateNames.map((_name, index) => ({
      localRef: `mention-${index}`,
      sourceRef: 'event',
      targetRef: `entity-${index}`,
      predicate: 'mentions',
      direction: 'directed',
      context: 'Provisional feed mention; no real-world participant role has been adjudicated.',
      confidence: title.includes(candidateNames[index]) ? 0.58 : 0.48,
      evidenceRefs: [`mention-evidence-${index}`],
    })),
    causalLinks: [],
    uncertainties: [{
      claim: 'Participant identities and semantic roles are provisional until full-text Reader enrichment.',
      reason: 'Feed ingestion has only the headline and publisher-provided snippet.',
      impact: 'medium',
      evidenceRefs: [],
    }],
  };

  const packet = normalizeKnowledgeExtractionPacket(raw, {
    kind: 'feed',
    title,
    content: body,
    url: article.link || article.url || article.sourceUrl || undefined,
    publisher: publisher || undefined,
    publishedAt: article.pubDate,
    extractionMethod: 'feed-provisional',
  });
  const canonicalClassifiers = knowledgeTopics.map((assignment) => ({
    dimension: 'article_topic',
    value: assignment.slug,
    confidence: articleTopicEvidenceConfidence(assignment),
    id: assignment.id,
    slug: assignment.slug,
    evidence: topicClassifierEvidence(assignment),
  }));
  return {
    ...packet,
    classifiers: [
      ...canonicalClassifiers,
      ...packet.classifiers.filter((item) => item.dimension !== 'article_topic'),
    ],
  };
}

function compact(value: unknown, max: number) {
  const text = String(value || '').replace(/\s+/g, ' ').trim();
  return text.length > max ? sentencesWithin(text, max) : text;
}
