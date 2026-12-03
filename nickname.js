// Nickname rules and the profanity check.
// The English list comes from the "obscenity" package, which also catches
// look-alike spellings (sh1t, b00bs and so on). The extra lists below cover
// French (we're in Ottawa), names that could impersonate staff roles, and
// anything you want to add later. Everything is checked on the server.

const {
  RegExpMatcher,
  englishDataset,
  englishRecommendedTransformers,
} = require('obscenity');

const matcher = new RegExpMatcher({
  ...englishDataset.build(),
  ...englishRecommendedTransformers,
});

// Matched as whole words after cleanup.
const EXTRA_WORDS = [
  // French and Québécois
  'merde', 'putain', 'pute', 'salope', 'salaud', 'connard', 'conne', 'con',
  'encule', 'enculer', 'batard', 'tabarnak', 'tabarnac', 'tabernak', 'calisse',
  'caliss', 'crisse', 'osti', 'ostie', 'hostie', 'ciboire', 'baise', 'baiser',
  'chienne', 'niaiseux', 'fif', 'tapette',
  // Things that shouldn't be a nickname at work
  'nazi', 'hitler', 'kkk', 'isis', 'drugs', 'cocaine', 'weed', 'meth',
  'sexy', 'sex', 'porn', 'nude', 'nudes', 'horny', 'boobs', 'kill', 'killer',
  'suicide', 'rape', 'rapist', 'terrorist',
  // Looks official or confusing on the leaderboard
  'admin', 'administrator', 'moderator', 'manager', 'management', 'security',
  'surveillance', 'hr', 'ceo', 'gm', 'host', 'system', 'anonymous', 'null',
  'undefined', 'test',
];

// Matched anywhere inside the name, even with spaces or symbols removed.
const EXTRA_FRAGMENTS = [
  'fuck', 'shit', 'bitch', 'nigg', 'fagg', 'whore', 'slut', 'retard',
  'pussy', 'penis', 'vagina', 'dildo', 'tabarn', 'calis', 'encul',
  'salope', 'putain',
];

const LEET = { '0': 'o', '1': 'i', '3': 'e', '4': 'a', '5': 's', '7': 't', '8': 'b', '@': 'a', '$': 's', '!': 'i' };

function fold(str) {
  return str
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // strip accents
    .toLowerCase();
}

function deLeet(str) {
  return str.replace(/[0134578@$!]/g, (c) => LEET[c]);
}

function cleanNickname(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim();
}

// Returns null when fine, or a short message for the player.
function checkNickname(raw) {
  const name = cleanNickname(raw);
  if (name.length < 2) return 'Pick a nickname with at least 2 characters.';
  if (name.length > 18) return 'Keep your nickname to 18 characters or less.';
  if (!/^[\p{L}\p{N} ._'’-]+$/u.test(name)) {
    return 'Use letters, numbers, spaces, dots, dashes or apostrophes only.';
  }
  if (!/\p{L}/u.test(name)) return 'Your nickname needs at least one letter.';

  const folded = fold(name);
  const variants = new Set([
    folded,
    deLeet(folded),
    folded.replace(/[^a-z0-9]/g, ''),
    deLeet(folded).replace(/[^a-z]/g, ''),
  ]);

  const words = deLeet(folded).split(/[^a-z]+/).filter(Boolean);
  const bad =
    [...variants].some((v) => matcher.hasMatch(v)) ||
    words.some((w) => EXTRA_WORDS.includes(w)) ||
    [...variants].some((v) => EXTRA_FRAGMENTS.some((f) => v.includes(f)));

  if (bad) return "That nickname won't work here. Try something you'd say at the staff party.";
  return null;
}

// Used for "is this nickname taken" so Mika and mika count as the same.
function nicknameKey(raw) {
  return fold(cleanNickname(raw)).replace(/[^a-z0-9\p{L}]/gu, '');
}

// ---------- real names ----------
// Real names are only shown to organizers, so they skip the profanity check
// (plenty of real surnames would trip it). They do need to look like a name.

function cleanRealName(raw) {
  return String(raw || '').replace(/\s+/g, ' ').trim();
}

function checkRealName(raw) {
  const name = cleanRealName(raw);
  if (!name) return 'Enter your first and last name.';
  if (name.length > 50) return 'Keep your name to 50 characters or less.';
  if (!/^[\p{L} .,'’()-]+$/u.test(name)) return 'Use letters only in your name.';
  const words = name.split(/[\s,]+/).filter((w) => /\p{L}/u.test(w));
  if (words.length < 2) return 'Enter your first and last name, so we know who to give prizes to.';
  return null;
}

// "Alex  Smith", "alex smith" and "Álex Smith" all count as the same person.
function realNameKey(raw) {
  return fold(cleanRealName(raw)).replace(/[^\p{L}]+/gu, ' ').trim();
}

module.exports = { checkNickname, cleanNickname, nicknameKey, checkRealName, cleanRealName, realNameKey };
