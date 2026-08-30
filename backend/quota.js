// quota.js
// Tracks a rough daily call count per provider. These are subscription/free-tier
// tools, not metered APIs, so this is a soft counter to drive fallback routing -
// not a precise token ledger.

const fs = require("fs");
const path = require("path");

const DATA_FILE = path.join(__dirname, "data", "quota.json");

// Conservative defaults based on published free-tier behavior at time of writing.
// Confirm current limits against each provider's own docs - they change often.
const DAILY_CAPS = {
  gemini: Number(process.env.GEMINI_DAILY_CAP || 20),
  codex: Number(process.env.CODEX_DAILY_CAP || 15),
  claude: 0 // no automated free path - manual only
};

function today() {
  return new Date().toISOString().slice(0, 10);
}

function load() {
  try {
    const raw = fs.readFileSync(DATA_FILE, "utf8");
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

function save(state) {
  fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
  fs.writeFileSync(DATA_FILE, JSON.stringify(state, null, 2));
}

function getState(provider) {
  const state = load();
  const day = today();
  if (!state[provider] || state[provider].date !== day) {
    state[provider] = { date: day, count: 0 };
    save(state);
  }
  return state[provider];
}

function remaining(provider) {
  const cap = DAILY_CAPS[provider] ?? 0;
  const used = getState(provider).count;
  return Math.max(0, cap - used);
}

function increment(provider) {
  const state = load();
  const day = today();
  if (!state[provider] || state[provider].date !== day) {
    state[provider] = { date: day, count: 0 };
  }
  state[provider].count += 1;
  save(state);
  return state[provider].count;
}

function summary() {
  return Object.keys(DAILY_CAPS).reduce((acc, provider) => {
    acc[provider] = {
      cap: DAILY_CAPS[provider],
      remaining: remaining(provider),
      used: getState(provider).count
    };
    return acc;
  }, {});
}

module.exports = { remaining, increment, summary, DAILY_CAPS };
