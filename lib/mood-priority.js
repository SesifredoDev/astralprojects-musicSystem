// Steers the discover feed towards moods that have the least music so far
// (same per-mood totals the admin page shows).

import { moodFamily } from "@/lib/auto-tagger";

const idOf = tag => String(tag?.id || tag?._id || "");
// Seconds of music at which a mood's "need" halves (10 minutes).
const HALF_NEED_SECONDS = 600;

export function moodTotals(songs) {
  const totals = new Map();
  songs.forEach(song => {
    const duration = Math.max(0, Number(song?.durationSeconds) || 0);
    (song?.moods || []).forEach(tag => {
      const id = idOf(tag) || String(tag || "");
      if (id) totals.set(id, (totals.get(id) || 0) + duration);
    });
  });
  return totals;
}

export function moodNeed(seconds) {
  return 1 / (1 + (Number(seconds) || 0) / HALF_NEED_SECONDS);
}

// How much a queued track helps: its neediest suggested mood. Untagged tracks rank last.
export function itemPriority(item, totals) {
  const needs = (item.moodIds || []).map(id => moodNeed(totals.get(id)));
  return needs.length ? Math.max(...needs) : 0;
}

// Upcoming cards, neediest first. A little jitter keeps equal-need tracks varied.
export function sortByNeed(items, totals) {
  return items
    .map(item => ({ item, key: itemPriority(item, totals) + Math.random() * 0.05 }))
    .sort((a, b) => b.key - a.key)
    .map(entry => entry.item);
}

// Search keyword weight: how needy the moods it usually brings are.
export function channelWeight(channel, moods, totals) {
  const families = new Set((channel.mood || []).map(moodFamily).filter(Boolean));
  const needs = moods
    .filter(mood => families.has(moodFamily(mood.name)))
    .map(mood => moodNeed(totals.get(idOf(mood))));
  // Keywords without mood hints (e.g. "medieval") still get picked sometimes.
  return 0.25 + (needs.length ? Math.max(...needs) : 0);
}

export function weightedSample(items, weightOf, count) {
  const pool = items.map(item => ({ item, weight: Math.max(0.0001, weightOf(item)) }));
  const picked = [];
  while (picked.length < count && pool.length) {
    const total = pool.reduce((sum, entry) => sum + entry.weight, 0);
    let roll = Math.random() * total;
    let index = pool.findIndex(entry => (roll -= entry.weight) <= 0);
    if (index < 0) index = pool.length - 1;
    picked.push(pool.splice(index, 1)[0].item);
  }
  return picked;
}

// Neediest moods first, for display.
export function neediestMoods(moods, totals, count) {
  return [...moods]
    .sort((a, b) => (totals.get(idOf(a)) || 0) - (totals.get(idOf(b)) || 0))
    .slice(0, count);
}
