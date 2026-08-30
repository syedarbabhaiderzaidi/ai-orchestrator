// llmRouter.js
// Asks one of the connected agents to decide, in its own words, who should
// lead a task and how (or whether) to split it - instead of guessing from
// keywords. Falls back to the rule-based router (router.js) whenever the
// LLM call errors, times out, or doesn't return parseable JSON, so a bad
// response never blocks the task.
//
// Cost note: this spends one real request from whichever connected provider
// has more free-tier quota to spare (chosen specifically so it doesn't eat
// into the scarcer provider's daily cap). If only one provider is connected,
// this step is skipped entirely - there's no decision to make.

const ruleRouter = require("./router");

const AGENT_DESCRIPTIONS = {
  codex: "a coding-focused agent - best for implementation, debugging, refactors, and anything touching a codebase",
  gemini: "a general-purpose agent - best for writing, research, planning, and non-code drafting"
};

function buildPrompt(taskText, availableIds) {
  const agentList = availableIds
    .map((id) => `- ${id}: ${AGENT_DESCRIPTIONS[id] || "a general-purpose agent"}`)
    .join("\n");

  return [
    "You are the routing brain for a small AI-orchestration tool.",
    "Decide how to split the following task between the available agents so it gets done well and quickly.",
    "",
    `Available agents (choose only from these): \n${agentList}`,
    "",
    `Task: "${taskText.replace(/"/g, "'")}"`,
    "",
    "Decide which single agent should be the \"leader\" (does the primary or hardest part).",
    "Only add a second \"helper\" entry if the task clearly has two separable parts - do not force a split that doesn't make sense.",
    "",
    "Respond with ONLY a single JSON object, no other text, no markdown code fences, matching exactly this shape:",
    '{"leader": "<agent id>", "subtasks": [{"provider": "<agent id>", "text": "<exact instruction for that agent>", "role": "leader"}], "reasoning": "<one short sentence>"}',
    "Include a second object in subtasks with \"role\": \"helper\" only if you are splitting the task."
  ].join("\n");
}

function extractJson(raw) {
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch {
    // Fall through to a looser extraction below.
  }
  const match = trimmed.match(/\{[\s\S]*\}/);
  if (!match) return null;
  try {
    return JSON.parse(match[0]);
  } catch {
    return null;
  }
}

function validate(parsed, allowedIds) {
  if (!parsed || typeof parsed !== "object") return null;
  if (!allowedIds.includes(parsed.leader)) return null;
  if (!Array.isArray(parsed.subtasks) || parsed.subtasks.length === 0) return null;

  const cleaned = [];
  for (const st of parsed.subtasks) {
    if (!st || typeof st !== "object") return null;
    if (!allowedIds.includes(st.provider)) return null;
    if (typeof st.text !== "string" || !st.text.trim()) return null;
    if (st.role !== "leader" && st.role !== "helper") return null;
    cleaned.push({ providerId: st.provider, text: st.text.trim(), role: st.role });
  }
  if (!cleaned.some((s) => s.role === "leader")) return null;

  return {
    leaderId: parsed.leader,
    assignments: cleaned,
    reason: null,
    meta: { usedLLMRouting: true, reasoning: typeof parsed.reasoning === "string" ? parsed.reasoning : null }
  };
}

// status: { gemini: {connected, remaining}, codex: {...}, claude: {...} }
async function plan(taskText, status, providers, onLog) {
  const availableIds = Object.keys(status).filter(
    (id) => status[id].connected && status[id].remaining > 0 && providers[id] && typeof providers[id].run === "function" && providers[id].freeTier
  );

  if (availableIds.length === 0) {
    return { leaderId: null, assignments: [], reason: "No connected provider has free-tier quota remaining today.", meta: { usedLLMRouting: false } };
  }

  if (availableIds.length === 1) {
    const onlyId = availableIds[0];
    return {
      leaderId: onlyId,
      assignments: [{ providerId: onlyId, text: taskText, role: "leader" }],
      reason: null,
      meta: { usedLLMRouting: false, reasoning: "only one connected provider - no decision to make" }
    };
  }

  // Spend the routing call on whichever available provider has more quota
  // to spare, to protect the scarcer one for the real work.
  const metaProviderId = [...availableIds].sort((a, b) => status[b].remaining - status[a].remaining)[0];
  const prompt = buildPrompt(taskText, availableIds);

  try {
    onLog(`[router] asking ${metaProviderId} to decide leadership and split...`);
    const raw = await providers[metaProviderId].run(prompt, () => {}); // suppress its own CLI chatter from the main log
    const parsed = extractJson(raw);
    const validated = validate(parsed, availableIds);
    if (!validated) {
      onLog(`[router] ${metaProviderId} didn't return a usable decision - falling back to rule-based routing`);
      return fallback(taskText, status);
    }
    onLog(`[router] leader: ${validated.leaderId}${validated.meta.reasoning ? ` (${validated.meta.reasoning})` : ""}`);
    return validated;
  } catch (err) {
    onLog(`[router] routing call to ${metaProviderId} failed (${err.message}) - falling back to rule-based routing`);
    return fallback(taskText, status);
  }
}

function fallback(taskText, status) {
  const result = ruleRouter.plan(taskText, status);
  return { ...result, meta: { usedLLMRouting: false, reasoning: "rule-based fallback" } };
}

module.exports = { plan };
