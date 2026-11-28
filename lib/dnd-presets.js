// Premade D&D ambience feed for the discover page.
//
// CHANNELS are small Jamendo searches (one tag each, so they don't run dry) that the
// feed rotates through. Each channel hints which atmospheres/moods it usually fits.
// Hints only break ties between tags the track's own metadata supports; the actual
// tagging lives in lib/auto-tagger.js.

export const CHANNELS = [
  { q: "tavern", atm: ["Tavern"], mood: ["happy", "cheerful", "joyful", "upbeat", "festive"] },
  { q: "medieval", atm: ["Tavern", "Citadel"], mood: [] },
  { q: "celtic", atm: ["Tavern", "Elves", "Grove"], mood: [] },
  { q: "irish", atm: ["Tavern"], mood: ["happy", "cheerful", "upbeat"] },
  { q: "folk", atm: ["Tavern", "Grove"], mood: [] },
  { q: "lute", atm: ["Tavern", "Citadel"], mood: ["calm", "peaceful"] },
  { q: "fantasy", atm: ["Fey", "Elves"], mood: ["mysterious", "wonder"] },
  { q: "epic", atm: ["Dragon", "Citadel", "Giants"], mood: ["epic", "heroic", "triumphant"] },
  { q: "orchestral", atm: ["Citadel", "Dragon"], mood: ["epic", "heroic"] },
  { q: "cinematic", atm: [], mood: ["epic", "dramatic", "tense"] },
  { q: "battle", atm: ["Dragon", "Giants"], mood: ["combat", "battle", "action", "intense"] },
  { q: "war", atm: ["Giants", "Citadel"], mood: ["combat", "battle", "intense"] },
  { q: "adventure", atm: [], mood: ["adventure", "exploration", "heroic"] },
  { q: "darkambient", atm: ["Drow", "Undead", "Oozes", "Cultists"], mood: ["dark", "ominous", "eerie"] },
  { q: "horror", atm: ["Undead", "Fiend", "Vampire"], mood: ["scary", "horror", "fear", "eerie"] },
  { q: "gothic", atm: ["Vampire", "Undead"], mood: ["dark", "ominous"] },
  { q: "suspense", atm: ["Drow", "Cultists"], mood: ["tense", "suspense", "mysterious"] },
  { q: "mysterious", atm: ["Fey", "Drow"], mood: ["mysterious", "eerie"] },
  { q: "drone", atm: ["Oozes", "Drow", "Cultists"], mood: ["dark", "eerie", "ominous"] },
  { q: "ritual", atm: ["Cultists", "Temple"], mood: ["dark", "mysterious"] },
  { q: "choir", atm: ["Sanctum", "Celestial", "Temple"], mood: ["epic", "sacred"] },
  { q: "sacred", atm: ["Sanctum", "Temple"], mood: ["calm", "peaceful"] },
  { q: "meditation", atm: ["Temple", "Sanctum", "Grove"], mood: ["calm", "peaceful", "relaxed"] },
  { q: "ethereal", atm: ["Celestial", "Elves", "Fey"], mood: ["calm", "wonder", "mysterious"] },
  { q: "space", atm: ["Celestial"], mood: ["wonder", "calm"] },
  { q: "harp", atm: ["Elves", "Fey", "Celestial"], mood: ["calm", "peaceful"] },
  { q: "flute", atm: ["Grove", "Elves"], mood: ["calm", "peaceful"] },
  { q: "forest", atm: ["Grove", "Elves", "Beasts"], mood: ["calm", "peaceful"] },
  { q: "nature", atm: ["Grove", "Beasts"], mood: ["calm", "peaceful", "relaxed"] },
  { q: "tribal", atm: ["Beasts", "Goblin", "Giants"], mood: ["tense", "intense"] },
  { q: "percussion", atm: ["Beasts", "Giants", "Dwarf"], mood: ["intense"] },
  { q: "arabic", atm: ["Desert"], mood: ["mysterious"] },
  { q: "oriental", atm: ["Desert", "Temple"], mood: ["mysterious", "calm"] },
  { q: "sea", atm: ["Nautical"], mood: ["calm", "adventure"] },
  { q: "pirate", atm: ["Nautical", "Tavern"], mood: ["adventure", "happy", "upbeat"] },
  { q: "steampunk", atm: ["Mechanical", "Gnome"], mood: ["quirky", "playful"] },
  { q: "industrial", atm: ["Mechanical", "Fiend"], mood: ["dark", "intense"] },
  { q: "whimsical", atm: ["Fey", "Gnome", "Goblin"], mood: ["playful", "quirky", "happy"] },
  { q: "viking", atm: ["Dwarf", "Giants"], mood: ["epic", "heroic"] },
  { q: "nordic", atm: ["Dwarf", "Giants"], mood: ["epic", "calm"] }
];

export function shuffled(list) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
