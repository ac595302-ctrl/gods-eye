export interface AlcoV41PromptTextMetrics {
  characters: number;
  words: number;
  nonEmptyLines: number;
  paragraphs: number;
  headings: number;
  numberedProcedureSteps: number;
  bulletItems: number;
  estimatedTokens: number;
  lexicalDiversity: number;
  windowedLexicalDiversity: number;
  repeatedParagraphRatio: number;
}

function normalizedWords(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9'-]+/g, ' ')
    .split(/\s+/)
    .map((word) => word.trim())
    .filter(Boolean);
}

function normalizedParagraphs(text: string): string[] {
  return text
    .split(/\n\s*\n/)
    .map((paragraph) => paragraph.replace(/\s+/g, ' ').trim().toLowerCase())
    .filter((paragraph) => paragraph.length >= 40);
}

export function estimatePromptTokens(text: string): number {
  const words = normalizedWords(text).length;
  // Use the larger of a character and word estimate so the audit does not
  // understate dense technical prompt text.
  return Math.ceil(Math.max(text.length / 4, words * 1.28));
}

function isPromptHeading(line: string): boolean {
  const value = line.trim();
  return /^[A-Z][A-Z0-9 .:/&()'\-]{4,}$/.test(value)
    || /^\d+\.\s+[A-Z][A-Z0-9 .:/&()'\-]{4,}$/.test(value);
}

function lexicalDiversityFor(words: readonly string[]): number {
  return words.length ? new Set(words).size / words.length : 0;
}

/**
 * Raw type-token ratio falls mechanically as a prompt grows, even when every
 * local section remains information-dense. Audit long assembled prompts with
 * near-equal 250-word windows while retaining the raw ratio for transparency.
 */
function windowedLexicalDiversity(words: readonly string[], targetWindow = 250): number {
  if (!words.length) return 0;
  const segmentCount = Math.max(1, Math.ceil(words.length / targetWindow));
  const segmentSize = Math.ceil(words.length / segmentCount);
  const scores: number[] = [];
  for (let start = 0; start < words.length; start += segmentSize) {
    scores.push(lexicalDiversityFor(words.slice(start, start + segmentSize)));
  }
  return scores.reduce((sum, score) => sum + score, 0) / scores.length;
}

export function measureAlcoV41PromptText(text: string): AlcoV41PromptTextMetrics {
  const words = normalizedWords(text);
  const lines = text.split('\n');
  const paragraphs = normalizedParagraphs(text);
  const uniqueParagraphs = new Set(paragraphs);
  const repeatedParagraphCount = Math.max(0, paragraphs.length - uniqueParagraphs.size);

  return {
    characters: text.length,
    words: words.length,
    nonEmptyLines: lines.filter((line) => line.trim().length > 0).length,
    paragraphs: paragraphs.length,
    headings: lines.filter(isPromptHeading).length,
    numberedProcedureSteps: lines.filter((line) => /^\s*\d+\.\s+/.test(line)).length,
    bulletItems: lines.filter((line) => /^\s*-\s+/.test(line)).length,
    estimatedTokens: estimatePromptTokens(text),
    lexicalDiversity: Number(lexicalDiversityFor(words).toFixed(4)),
    windowedLexicalDiversity: Number(windowedLexicalDiversity(words).toFixed(4)),
    repeatedParagraphRatio: paragraphs.length
      ? Number((repeatedParagraphCount / paragraphs.length).toFixed(4))
      : 0,
  };
}

function wordNgrams(text: string, size: number): Set<string> {
  const words = normalizedWords(text);
  const grams = new Set<string>();
  for (let index = 0; index <= words.length - size; index += 1) {
    grams.add(words.slice(index, index + size).join(' '));
  }
  return grams;
}

export function promptNgramOverlap(left: string, right: string, size = 4): number {
  const leftGrams = wordNgrams(left, size);
  const rightGrams = wordNgrams(right, size);
  if (!leftGrams.size || !rightGrams.size) return 0;
  let intersection = 0;
  for (const gram of leftGrams) if (rightGrams.has(gram)) intersection += 1;
  const union = leftGrams.size + rightGrams.size - intersection;
  return union ? Number((intersection / union).toFixed(4)) : 0;
}

export function countPromptMarker(text: string, marker: string): number {
  if (!marker) return 0;
  let count = 0;
  let cursor = 0;
  while (cursor < text.length) {
    const index = text.indexOf(marker, cursor);
    if (index < 0) break;
    count += 1;
    cursor = index + marker.length;
  }
  return count;
}
