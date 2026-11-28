// Keyword matching between free-text sources (Pixabay slugs, Jamendo tags)
// and the admin's mood/atmosphere tags.

export const MATCH_STOPWORDS = new Set([
  "the", "and", "for", "with", "from", "that", "this", "your", "you", "are", "into",
  "music", "song", "songs", "track", "main", "version", "edit", "mix", "full", "short",
  "loop", "intro", "outro", "instrumental", "background", "free", "royalty"
]);

export function tokenize(value) {
  return String(value || "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(word => word.length >= 3 && !MATCH_STOPWORDS.has(word));
}

export function wordsMatch(a, b) {
  if (a === b) return true;
  const [shorter, longer] = a.length <= b.length ? [a, b] : [b, a];
  // Loose stem match, e.g. "drama" ~ "dramatic", "chill" ~ "chilled".
  return shorter.length >= 5 && longer.startsWith(shorter);
}

export function matchTagsByKeywords(tags, keywords) {
  return tags
    .filter(tag => {
      const nameWords = tokenize(tag.name);
      const descriptionWords = tokenize(tag.description);
      return keywords.some(
        keyword =>
          nameWords.some(word => wordsMatch(word, keyword)) ||
          descriptionWords.includes(keyword)
      );
    })
    .map(tag => tag.id || tag._id);
}
