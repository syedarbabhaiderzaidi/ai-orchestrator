// router.js
// Decides which connected, in-quota provider leads a task, and whether the
// task should be split into a second sub-request delegated to the other
// connected provider. This is deliberately simple and rule-based - a good
// place to grow into a learned/LLM-based router later.

const quota = require("./quota");

const CODE_KEYWORDS = [
  "code", "bug", "refactor", "function", "api", "script", "debug",
  "implement", "class", "component", "repo", "test", "compile", "build a"
];

function looksLikeCode(text) {
  const lower = text.toLowerCase();
  return CODE_KEYWORDS.some((kw) => lower.includes(kw));
}

// Naive split: if the task has an "and" joining two asks, treat it as two
// subtasks. Good enough for a v1 rule-based router; a real leader model could
// do this decomposition step instead.
function splitTask(text) {
  const parts = text.split(/\band\b/i).map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) {
    return [parts[0], parts.slice(1).join(" and ")];
  }
  return [text];
}

function pickProvider(preferred, fallback, status) {
  for (const id of [preferred, fallback]) {
    const s = status[id];
    if (s && s.connected && s.remaining > 0) return id;
  }
  return null;
}

// status: { gemini: {connected, remaining}, codex: {...}, claude: {...} }
function plan(taskText, status) {
  const subtasks = splitTask(taskText);
  const codeLeaning = looksLikeCode(taskText);

  const leaderId = codeLeaning
    ? pickProvider("codex", "gemini", status)
    : pickProvider("gemini", "codex", status);

  if (!leaderId) {
    return { leaderId: null, assignments: [], reason: "No connected provider has free-tier quota remaining today." };
  }

  const helperId = pickProvider(
    leaderId === "codex" ? "gemini" : "codex",
    leaderId === "codex" ? "codex" : "gemini",
    status
  );

  const assignments = [{ providerId: leaderId, text: subtasks[0], role: "leader" }];

  if (subtasks[1] && helperId && helperId !== leaderId) {
    assignments.push({ providerId: helperId, text: subtasks[1], role: "helper" });
  } else if (subtasks[1]) {
    // No distinct helper available in quota - leader absorbs the rest.
    assignments[0].text = taskText;
  }

  return { leaderId, assignments, reason: null };
}

module.exports = { plan };
