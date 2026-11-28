// Evidence-based auto-tagging of Jamendo tracks onto the admin's D&D moods/atmospheres.
//
// What changed vs. the first version, and why tags now fit better:
//  - The search keyword is NOT evidence. Jamendo's fuzzy search returns loosely
//    related tracks, so a "tavern" result is only tagged Tavern if its own tags say so.
//  - Jamendo fields are weighted by how much they say about feel: vibe tags (vartags)
//    > genres/instruments > title words.
//  - Tempo (musicinfo.speed) and acoustic/electric push moods/atmospheres up or down,
//    e.g. a very fast track can't be "Calm", a slow drone can't be "Combat".
//  - Contradictions subtract: "happy" counts against Dark/Scary/Sad and vice versa.
//  - A tag needs real evidence (minimum score) and must be close to the best match,
//    so weak tail tags aren't added just to fill slots.
//  - Every pick carries human-readable reasons, and the admin's edits are learned.

import { tokenize, wordsMatch } from "@/lib/tag-matching";

const FIELD_WEIGHTS = { vibe: 3, genre: 2, instrument: 2, title: 1 };
const WEAK_FACTOR = 0.4;
const MIN_SCORE = { mood: 2.5, atmosphere: 2.5 };
const RELATIVE_CUTOFF = 0.55;
const MAX_TAGS = { mood: 2, atmosphere: 3 };
const HINT_BONUS = 1;
const LEARNED_CAP = 3;

// ---- Profiles ------------------------------------------------------------------
// strong/weak: words that signal the tag. against: words that contradict it.
// speed: score added per Jamendo tempo bucket. sound: acoustic/electric bias.

const MOOD_PROFILES = {
  calm: {
    strong: ["calm", "peaceful", "relaxing", "relax", "relaxation", "serene", "tranquil", "gentle", "soft", "meditation", "meditative", "quiet", "soothing"],
    weak: ["ambient", "newage", "dreamy", "chillout", "lounge", "piano", "harp", "slow"],
    against: ["energetic", "aggressive", "intense", "battle", "angry", "fast", "metal", "action", "horror"],
    speed: { verylow: 2, low: 1, high: -2, veryhigh: -3 }
  },
  happy: {
    strong: ["happy", "joyful", "joy", "cheerful", "upbeat", "fun", "festive", "positive", "uplifting", "celebration", "party"],
    weak: ["playful", "bright", "dance", "jig", "reel", "folk"],
    against: ["sad", "dark", "melancholic", "melancholy", "creepy", "horror", "sinister", "tragic", "scary"],
    speed: { verylow: -2, low: -1, high: 1 }
  },
  sad: {
    strong: ["sad", "melancholic", "melancholy", "sorrow", "sorrowful", "lament", "tragic", "grief", "mourning", "tears"],
    weak: ["emotional", "nostalgic", "nostalgia", "longing", "lonely", "piano", "cello"],
    against: ["happy", "cheerful", "festive", "upbeat", "fun", "party", "energetic"],
    speed: { verylow: 1, low: 1, high: -1, veryhigh: -2 }
  },
  epic: {
    strong: ["epic", "heroic", "powerful", "grand", "majestic", "triumphant", "glorious", "anthem"],
    weak: ["cinematic", "orchestral", "trailer", "soundtrack", "brass", "choir", "drums"],
    against: ["soft", "gentle", "quiet", "relaxing", "lullaby"],
    speed: { verylow: -2, low: -1, high: 1, veryhigh: 1 }
  },
  tense: {
    strong: ["tense", "tension", "suspense", "suspenseful", "thriller", "anxious", "nervous", "urgent"],
    weak: ["dark", "cinematic", "mysterious", "pulse", "strings"],
    against: ["happy", "relaxing", "cheerful", "peaceful", "romantic"],
    speed: { verylow: -1, medium: 0.5, high: 0.5 }
  },
  mysterious: {
    strong: ["mysterious", "mystery", "enigmatic", "mystical", "mystic", "magical", "magic", "arcane"],
    weak: ["ethereal", "dreamy", "ambient", "atmospheric", "darkambient", "celesta", "space"],
    against: ["happy", "party", "upbeat", "energetic", "funny"],
    speed: { verylow: 1, low: 1, veryhigh: -2 }
  },
  dark: {
    strong: ["dark", "darkness", "sinister", "ominous", "gloomy", "evil", "darkambient", "menacing", "doom"],
    weak: ["gothic", "drone", "industrial", "horror", "cello", "lowpitched"],
    against: ["happy", "cheerful", "joyful", "festive", "bright", "uplifting", "fun"],
    speed: { veryhigh: -1 }
  },
  scary: {
    strong: ["scary", "horror", "fear", "terror", "creepy", "spooky", "frightening", "haunted", "nightmare"],
    weak: ["eerie", "dark", "darkambient", "drone", "dissonant", "noise"],
    against: ["happy", "cheerful", "relaxing", "romantic", "festive", "fun"],
    speed: {}
  },
  eerie: {
    strong: ["eerie", "creepy", "haunting", "unsettling", "spooky", "ghostly", "uncanny"],
    weak: ["darkambient", "drone", "ambient", "mysterious", "experimental", "atmospheric"],
    against: ["happy", "cheerful", "festive", "upbeat", "party"],
    speed: { verylow: 1, low: 0.5, high: -1, veryhigh: -2 }
  },
  combat: {
    strong: ["battle", "fight", "fighting", "combat", "action", "war", "aggressive", "warrior", "boss"],
    weak: ["energetic", "intense", "drums", "percussion", "epic", "metal", "trailer", "fast"],
    against: ["calm", "relaxing", "peaceful", "soft", "gentle", "lullaby", "meditation", "romantic", "happy", "festive", "cheerful", "fun"],
    speed: { verylow: -3, low: -2, high: 2, veryhigh: 3 }
  },
  adventure: {
    strong: ["adventure", "journey", "quest", "exploration", "explore", "travel", "voyage", "wander"],
    weak: ["heroic", "cinematic", "orchestral", "folk", "uplifting"],
    against: ["horror", "sad", "lullaby"],
    speed: { medium: 1, high: 0.5, verylow: -1 }
  },
  romantic: {
    strong: ["romantic", "love", "tender", "romance", "passion", "passionate"],
    weak: ["waltz", "violin", "piano", "soft", "emotional"],
    against: ["horror", "aggressive", "battle", "creepy"],
    speed: { veryhigh: -2 }
  },
  playful: {
    strong: ["playful", "quirky", "whimsical", "funny", "comedy", "humorous", "silly", "mischievous"],
    weak: ["fun", "pizzicato", "happy", "children", "cartoon", "bouncy"],
    against: ["dark", "sad", "horror", "epic", "tragic"],
    speed: { verylow: -1 }
  },
  sacred: {
    strong: ["sacred", "spiritual", "holy", "divine", "prayer", "worship", "hymn", "gregorian"],
    weak: ["choir", "organ", "chant", "meditation", "church"],
    against: ["party", "aggressive", "metal", "funny"],
    speed: { veryhigh: -2 }
  }
};

// Admin mood names → profile. Unlisted names fall back to their own words.
const MOOD_ALIASES = {
  calm: "calm", peaceful: "calm", relaxed: "calm", relaxing: "calm", serene: "calm", tranquil: "calm", chill: "calm", quiet: "calm",
  happy: "happy", cheerful: "happy", joyful: "happy", upbeat: "happy", festive: "happy", merry: "happy", jolly: "happy", lively: "happy",
  sad: "sad", melancholic: "sad", melancholy: "sad", sorrowful: "sad", somber: "sad", sombre: "sad", grief: "sad", tragic: "sad",
  epic: "epic", heroic: "epic", triumphant: "epic", victorious: "epic", majestic: "epic", grand: "epic", glorious: "epic",
  tense: "tense", tension: "tense", suspense: "tense", suspenseful: "tense", anxious: "tense", stealth: "tense", sneaky: "tense",
  mysterious: "mysterious", mystery: "mysterious", mystical: "mysterious", magical: "mysterious", wonder: "mysterious", arcane: "mysterious",
  dark: "dark", ominous: "dark", sinister: "dark", gloomy: "dark", evil: "dark", menacing: "dark", foreboding: "dark",
  scary: "scary", horror: "scary", fear: "scary", terror: "scary", frightening: "scary", dread: "scary",
  eerie: "eerie", creepy: "eerie", haunting: "eerie", spooky: "eerie", unsettling: "eerie",
  combat: "combat", battle: "combat", action: "combat", intense: "combat", aggressive: "combat", fight: "combat", war: "combat",
  adventure: "adventure", exploration: "adventure", journey: "adventure", travel: "adventure", explore: "adventure",
  romantic: "romantic", love: "romantic", tender: "romantic",
  playful: "playful", quirky: "playful", whimsical: "playful", funny: "playful", comedic: "playful", silly: "playful",
  sacred: "sacred", holy: "sacred", spiritual: "sacred", divine: "sacred", reverent: "sacred"
};

const ATMOSPHERE_PROFILES = {
  beasts: {
    strong: ["tribal", "primal", "jungle", "animal", "beast", "savage", "hunt", "hunting", "wild", "roar"],
    weak: ["percussion", "drums", "didgeridoo", "nature", "world", "ethnic"],
    against: ["piano", "lounge", "romantic", "waltz"],
    sound: { acoustic: 0.5 }
  },
  celestial: {
    strong: ["celestial", "heavenly", "angelic", "cosmic", "stars", "astral", "heaven", "space", "galaxy"],
    weak: ["ethereal", "choir", "ambient", "newage", "dreamy", "synthesizer", "pad", "harp"],
    against: ["horror", "aggressive", "metal", "folk"],
    speed: { verylow: 1, low: 0.5, veryhigh: -2 }
  },
  citadel: {
    strong: ["castle", "kingdom", "royal", "fanfare", "noble", "king", "queen", "throne", "court", "march"],
    weak: ["medieval", "brass", "trumpet", "orchestral", "epic", "baroque", "harpsichord", "classical"],
    against: ["electronic", "jungle", "tribal", "horror"],
    sound: { electric: -1 }
  },
  cultists: {
    strong: ["ritual", "occult", "cult", "sinister", "satanic", "summoning", "sacrifice", "pagan"],
    weak: ["chant", "darkambient", "dark", "drone", "choir", "drums", "experimental"],
    against: ["happy", "cheerful", "romantic", "festive"]
  },
  desert: {
    strong: ["desert", "arabic", "arabian", "egypt", "egyptian", "persian", "oud", "sahara", "bedouin", "sand"],
    weak: ["oriental", "middleeastern", "world", "darbuka", "duduk", "sitar", "ethnic"],
    against: ["celtic", "irish", "nordic", "sea"]
  },
  dragon: {
    strong: ["dragon", "dragons", "fire", "inferno", "wyrm"],
    weak: ["epic", "heroic", "battle", "orchestral", "choir", "brass", "drums", "trailer"],
    against: ["calm", "lullaby", "romantic", "happy"],
    speed: { verylow: -1, high: 0.5, veryhigh: 0.5 }
  },
  drow: {
    strong: ["underground", "cave", "cavern", "underdark", "abyss", "depths", "spider"],
    weak: ["darkambient", "dark", "eerie", "drone", "mysterious", "electronic", "experimental"],
    against: ["happy", "festive", "folk", "sunny"],
    speed: { veryhigh: -1 }
  },
  dwarf: {
    strong: ["dwarf", "dwarven", "mountain", "forge", "anvil", "mine", "mines", "hammer"],
    weak: ["viking", "nordic", "drums", "choir", "lowpitched", "folk", "percussion"],
    against: ["romantic", "lounge", "ethereal"],
    sound: { acoustic: 0.5 }
  },
  elves: {
    strong: ["elf", "elves", "elven", "elvish", "enchanted", "fairytale", "lothlorien"],
    weak: ["ethereal", "harp", "celtic", "flute", "dreamy", "newage", "strings", "magical"],
    against: ["metal", "industrial", "aggressive", "horror"],
    sound: { acoustic: 1, electric: -1 },
    speed: { veryhigh: -1 }
  },
  fey: {
    strong: ["fairy", "faerie", "fey", "pixie", "sprite", "whimsical", "enchanted", "wonderland"],
    weak: ["magical", "musicbox", "celesta", "glockenspiel", "harp", "playful", "dreamy", "bells"],
    against: ["metal", "industrial", "war", "horror"]
  },
  fiend: {
    strong: ["hell", "demon", "demonic", "infernal", "devil", "satanic", "evil", "diabolic"],
    weak: ["industrial", "dark", "metal", "darkambient", "noise", "aggressive", "distorted"],
    against: ["happy", "peaceful", "romantic", "angelic"]
  },
  giants: {
    strong: ["giant", "giants", "titan", "titans", "colossal", "colossus", "huge", "massive"],
    weak: ["taiko", "drums", "heavy", "war", "epic", "brass", "lowpitched", "percussion"],
    against: ["soft", "delicate", "musicbox", "lullaby"],
    speed: { verylow: 0.5, low: 0.5 }
  },
  gnome: {
    strong: ["gnome", "clockwork", "tinker", "tinkering", "gadget", "inventor"],
    weak: ["quirky", "pizzicato", "playful", "whimsical", "glockenspiel", "accordion", "bouncy"],
    against: ["dark", "horror", "epic", "sad"]
  },
  goblin: {
    strong: ["goblin", "goblins", "mischief", "mischievous", "sneaky", "gremlin", "imp"],
    weak: ["quirky", "comedy", "playful", "tribal", "bassoon", "pizzicato", "percussion"],
    against: ["romantic", "majestic", "sacred", "ethereal"]
  },
  grove: {
    strong: ["forest", "woods", "woodland", "grove", "druid", "pastoral", "meadow", "birds", "nature", "garden"],
    weak: ["flute", "harp", "acoustic", "folk", "peaceful", "relaxing", "newage", "celtic", "guitar"],
    against: ["industrial", "metal", "electronic", "horror", "urban"],
    sound: { acoustic: 1, electric: -1.5 }
  },
  mechanical: {
    strong: ["mechanical", "machine", "machines", "steampunk", "industrial", "clockwork", "factory", "robot", "cyber"],
    weak: ["electronic", "synthesizer", "glitch", "techno", "metallic", "percussion"],
    against: ["folk", "celtic", "nature", "harp", "pastoral"],
    sound: { electric: 1.5, acoustic: -1 }
  },
  nautical: {
    strong: ["sea", "ocean", "sailor", "sailing", "shanty", "waves", "pirate", "pirates", "ship", "nautical", "harbor", "harbour"],
    weak: ["accordion", "fiddle", "folk", "water", "adventure"],
    against: ["desert", "industrial"]
  },
  oozes: {
    strong: ["dungeon", "slime", "sewer", "bubbling", "swamp", "ooze", "goo", "bog"],
    weak: ["creepy", "drone", "darkambient", "experimental", "eerie", "glitch", "noise"],
    against: ["happy", "majestic", "festive", "romantic"]
  },
  sanctum: {
    strong: ["sanctuary", "sanctum", "church", "cathedral", "monastery", "chapel", "abbey"],
    weak: ["organ", "choir", "sacred", "hymn", "gregorian", "spiritual", "bells"],
    against: ["party", "metal", "funny", "electronic"],
    speed: { veryhigh: -2 }
  },
  tavern: {
    strong: ["tavern", "inn", "pub", "drinking", "bard", "jig", "reel", "irish", "celtic", "medieval"],
    weak: ["folk", "lute", "fiddle", "violin", "accordion", "mandolin", "bagpipe", "bagpipes", "whistle", "acoustic", "guitar", "dance"],
    against: ["dark", "horror", "creepy", "sad", "drone", "darkambient", "industrial", "electronic", "space"],
    sound: { acoustic: 1, electric: -1.5 },
    speed: { verylow: -2, low: -1, medium: 0.5, high: 1 }
  },
  temple: {
    strong: ["temple", "monk", "monks", "shrine", "zen", "buddhist", "tibetan", "gregorian", "chant"],
    weak: ["meditation", "sacred", "gong", "bells", "spiritual", "asian", "oriental", "choir"],
    against: ["party", "metal", "funny", "industrial"],
    speed: { verylow: 1, low: 0.5, veryhigh: -2 }
  },
  undead: {
    strong: ["undead", "graveyard", "cemetery", "haunted", "ghost", "ghosts", "zombie", "necromancer", "crypt", "tomb", "skeleton"],
    weak: ["horror", "creepy", "darkambient", "gothic", "eerie", "drone", "organ"],
    against: ["happy", "festive", "cheerful", "sunny"]
  },
  vampire: {
    strong: ["vampire", "vampires", "dracula", "gothic", "nosferatu", "bloodlust", "transylvania"],
    weak: ["harpsichord", "waltz", "victorian", "organ", "baroque", "dark", "romantic", "strings", "cello"],
    against: ["happy", "festive", "tribal", "folk"]
  }
};

// Modern genres that rarely suit D&D / TTRPG ambience. Each one counts against every
// atmosphere, so e.g. a "rock, pop, celtic" track is NOT a Tavern/Elves/Grove track just
// because of the celtic tag. A modern-genre track left with no atmosphere is off-theme.
const MODERN_GENRES = new Set([
  "pop", "rock", "poprock", "indie", "indierock", "alternative", "grunge", "punk", "hiphop", "rap",
  "rnb", "soul", "dance", "house", "techno", "trance", "dubstep", "edm", "electropop", "trap",
  "reggae", "ska", "funk", "disco", "latin", "country", "kpop", "jpop", "reggaeton", "dancehall",
  "blues", "jazz", "lounge", "swing"
]);
const MODERN_PENALTY = 2;

const GENERIC_WORDS = new Set(["atmosphere", "mood", "moods", "tag", "tags"]);
const idOf = tag => String(tag?.id || tag?._id || "");
const clamp = (value, max) => Math.max(-max, Math.min(max, value));

// ---- Track evidence ---------------------------------------------------------------

function wordsOf(values) {
  // Jamendo tags are sometimes compound ("darkambient", "lowpitched"); keep both the
  // raw lower-cased tag and its tokens so either form can match a profile word.
  return [
    ...new Set(
      (values || []).flatMap(value => {
        const raw = String(value || "").toLowerCase().replace(/[^a-z0-9]/g, "");
        return raw.length >= 3 ? [raw, ...tokenize(value)] : tokenize(value);
      })
    )
  ];
}

export function trackEvidence(track) {
  const info = track?.musicinfo || {};
  const tags = info.tags || {};
  return {
    vibe: wordsOf(tags.vartags),
    genre: wordsOf(tags.genres),
    instrument: wordsOf(tags.instruments),
    title: wordsOf([track?.name, track?.album_name]),
    speed: String(info.speed || "").toLowerCase(),
    sound: String(info.acousticelectric || "").toLowerCase()
  };
}

// Words used for learning from the admin's edits (title words are too noisy).
export function learningWords(evidence) {
  return [...new Set([...evidence.vibe, ...evidence.genre, ...evidence.instrument])];
}

function fieldHits(words, evidence) {
  const hits = [];
  for (const field of ["vibe", "genre", "instrument", "title"]) {
    for (const word of words) {
      const match = evidence[field].find(candidate => wordsMatch(candidate, word));
      if (match) hits.push({ field, word: match });
    }
  }
  // One word can appear in several fields; count it once at its strongest field.
  const best = new Map();
  hits.forEach(hit => {
    const current = best.get(hit.word);
    if (!current || FIELD_WEIGHTS[hit.field] > FIELD_WEIGHTS[current.field]) best.set(hit.word, hit);
  });
  return [...best.values()];
}

const FIELD_LABEL = { vibe: "vibe", genre: "genre", instrument: "instrument", title: "title" };
const SPEED_LABEL = { verylow: "very slow", low: "slow", medium: "mid tempo", high: "fast", veryhigh: "very fast" };

function profileFor(tag, profiles, aliases) {
  const name = String(tag?.name || "").toLowerCase().trim();
  const key = aliases ? aliases[name] : name;
  if (key && profiles[key]) return profiles[key];
  // Unknown tag name: use its own words (and any alias the words resolve to).
  const nameWords = tokenize(name).filter(word => !GENERIC_WORDS.has(word));
  const viaWords = nameWords.map(word => profiles[aliases ? aliases[word] : word]).find(Boolean);
  if (viaWords) return viaWords;
  return { strong: nameWords, weak: tokenize(tag?.description).filter(word => !GENERIC_WORDS.has(word) && !nameWords.includes(word)), against: [] };
}

function scoreTag(tag, profile, evidence, { hinted, learned, modernPenalty }) {
  const reasons = [];
  let score = 0;
  const strongHits = fieldHits(profile.strong || [], evidence);
  const weakHits = fieldHits(profile.weak || [], evidence).filter(
    hit => !strongHits.some(strong => strong.word === hit.word)
  );
  // Tempo, sound, search and learning can only adjust a tag the track's own tags
  // already support: one strong word, or two weak ones.
  const hasEvidence = strongHits.length > 0 || weakHits.length >= 2;

  strongHits.forEach(hit => {
    score += FIELD_WEIGHTS[hit.field];
    reasons.push(`${hit.word} (${FIELD_LABEL[hit.field]})`);
  });
  weakHits.forEach(hit => {
    score += FIELD_WEIGHTS[hit.field] * WEAK_FACTOR;
    reasons.push(`${hit.word} (${FIELD_LABEL[hit.field]}, weak)`);
  });
  // Bonus when the admin's exact tag name shows up in the track's tags.
  const ownName = String(tag.name || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  if (ownName && [...evidence.vibe, ...evidence.genre].includes(ownName)) score += 1;

  const contradictions = fieldHits(profile.against || [], evidence);
  contradictions.forEach(hit => {
    score -= FIELD_WEIGHTS[hit.field] * 0.8;
  });
  if (contradictions.length) reasons.push(`but ${contradictions.map(hit => hit.word).join(", ")}`);

  if (modernPenalty) {
    const modern = evidence.genre.filter(word => MODERN_GENRES.has(word));
    if (modern.length) {
      score -= modern.length * MODERN_PENALTY;
      reasons.push(`but ${modern.join(", ")} (modern genre)`);
    }
  }

  const speedDelta = profile.speed?.[evidence.speed] || 0;
  if (speedDelta) {
    score += speedDelta;
    reasons.push(`${SPEED_LABEL[evidence.speed]} tempo ${speedDelta > 0 ? "+" : "−"}`);
  }
  const soundDelta = profile.sound?.[evidence.sound] || 0;
  if (soundDelta) {
    score += soundDelta;
    reasons.push(`${evidence.sound} ${soundDelta > 0 ? "+" : "−"}`);
  }

  if (learned) {
    const words = learningWords(evidence);
    const delta = clamp(words.reduce((sum, word) => sum + (learned[word] || 0), 0) * 0.5, LEARNED_CAP);
    if (Math.abs(delta) >= 0.5) {
      score += delta;
      reasons.push(`your past edits ${delta > 0 ? "+" : "−"}`);
    }
  }

  if (!hasEvidence) {
    return { id: idOf(tag), name: tag.name, score: Math.min(score, 0), reasons };
  }
  // The search keyword only breaks ties between tags that already have evidence.
  if (hinted && score > 0) {
    score += HINT_BONUS;
    reasons.push("fits search");
  }
  return { id: idOf(tag), name: tag.name, score, reasons };
}

function pick(scored, kind) {
  const viable = scored.filter(entry => entry.score >= MIN_SCORE[kind]).sort((a, b) => b.score - a.score);
  if (!viable.length) return [];
  const best = viable[0].score;
  // Near-synonyms (e.g. Epic and Heroic share a profile) would always score the same;
  // keep only the best of each so the second slot can say something different.
  const usedProfiles = new Set();
  return viable
    .filter(entry => entry.score >= best * RELATIVE_CUTOFF)
    .filter(entry => {
      if (usedProfiles.has(entry.profile)) return false;
      usedProfiles.add(entry.profile);
      return true;
    })
    .slice(0, MAX_TAGS[kind]);
}

// Returns { moodIds, atmosphereIds, reasons: { [tagId]: string[] }, evidence, offTheme }.
export function autoTag(track, channel, moods, atmospheres, learnedWeights = {}) {
  const evidence = trackEvidence(track);
  const moodHints = new Set((channel?.mood || []).map(name => MOOD_ALIASES[name] || name));
  const atmosphereHints = new Set((channel?.atm || []).map(name => name.toLowerCase()));

  const moodScores = moods.map(tag => {
    const profile = profileFor(tag, MOOD_PROFILES, MOOD_ALIASES);
    const family = MOOD_ALIASES[String(tag.name || "").toLowerCase()] || "";
    return {
      ...scoreTag(tag, profile, evidence, { hinted: moodHints.has(family), learned: learnedWeights[idOf(tag)] }),
      profile
    };
  });
  const atmosphereScores = atmospheres.map(tag => {
    const profile = profileFor(tag, ATMOSPHERE_PROFILES, null);
    return {
      ...scoreTag(tag, profile, evidence, {
        hinted: atmosphereHints.has(String(tag.name || "").toLowerCase()),
        learned: learnedWeights[idOf(tag)],
        modernPenalty: true
      }),
      profile
    };
  });

  const moodPicks = pick(moodScores, "mood");
  const atmospherePicks = pick(atmosphereScores, "atmosphere");
  const reasons = {};
  [...moodPicks, ...atmospherePicks].forEach(entry => {
    reasons[entry.id] = entry.reasons;
  });

  const modernGenres = evidence.genre.filter(word => MODERN_GENRES.has(word));
  const offTheme = modernGenres.length > 0 && atmospherePicks.length === 0;

  return {
    moodIds: moodPicks.map(entry => entry.id),
    atmosphereIds: atmospherePicks.map(entry => entry.id),
    reasons,
    evidence,
    offTheme,
    modernGenres
  };
}

// ---- Learning from the admin's edits ------------------------------------------------

const LEARNING_KEY = "music_admin_tag_learning";
const MAX_WEIGHT = 5;

export function loadLearnedWeights() {
  try {
    const value = JSON.parse(window.localStorage.getItem(LEARNING_KEY) || "{}");
    return value && typeof value === "object" ? value : {};
  } catch (_error) {
    return {};
  }
}

// Tags the admin added get +1 per track word, tags they removed get −1, so the same
// kind of track is tagged their way next time.
export function learnFromEdit(weights, evidence, suggestedIds, finalIds) {
  const words = learningWords(evidence);
  if (!words.length) return weights;
  const next = { ...weights };
  const adjust = (tagId, delta) => {
    const entry = { ...(next[tagId] || {}) };
    words.forEach(word => {
      entry[word] = clamp((entry[word] || 0) + delta, MAX_WEIGHT);
      if (entry[word] === 0) delete entry[word];
    });
    next[tagId] = entry;
  };
  finalIds.filter(id => !suggestedIds.includes(id)).forEach(id => adjust(id, 1));
  suggestedIds.filter(id => !finalIds.includes(id)).forEach(id => adjust(id, -1));
  try {
    window.localStorage.setItem(LEARNING_KEY, JSON.stringify(next));
  } catch (_error) {
    // Storage blocked: learning still applies for this session.
  }
  return next;
}

export function resetLearnedWeights() {
  try {
    window.localStorage.removeItem(LEARNING_KEY);
  } catch (_error) {
    // ignore
  }
  return {};
}

// Profile family for a mood name or channel hint ("Peaceful" → "calm"), or "".
export function moodFamily(name) {
  const lower = String(name || "").toLowerCase().trim();
  if (MOOD_ALIASES[lower]) return MOOD_ALIASES[lower];
  const viaWord = tokenize(lower).map(word => MOOD_ALIASES[word]).find(Boolean);
  return viaWord || "";
}
