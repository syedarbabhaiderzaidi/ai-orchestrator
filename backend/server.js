// server.js
// Backend orchestrator. Must run on a persistent host (your own machine, a
// VPS, or a PaaS box you can SSH into) - NOT Netlify Functions. See README
// for why: this process shells out to locally-installed, already-logged-in
// CLI agents (Codex CLI, Antigravity/Gemini CLI) that rely on persistent
// OAuth session files on disk. Serverless functions are stateless and
// short-lived, so they can't hold that session or run a long CLI call.

const express = require("express");
const cors = require("cors");
const crypto = require("crypto");

const gemini = require("./adapters/gemini");
const codex = require("./adapters/codex");
const claude = require("./adapters/claude");
const quota = require("./quota");
const smartRouter = require("./llmRouter");

const PROVIDERS = { gemini, codex, claude };

const app = express();
app.use(cors());
app.use(express.json());

// In-memory task store. A single backend process is the assumed deployment
// shape here; swap for a real store (Redis, a DB) if you need multiple
// backend instances.
const tasks = new Map(); // taskId -> { listeners: Set<res>, log: [], done, result, error }

function emit(taskId, event, data) {
  const task = tasks.get(taskId);
  if (!task) return;
  task.log.push({ event, data });
  for (const res of task.listeners) {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  }
}

app.get("/health", (_req, res) => res.json({ ok: true }));

app.get("/api/providers/status", async (_req, res) => {
  const quotaSummary = quota.summary();
  const status = {};
  for (const [id, provider] of Object.entries(PROVIDERS)) {
    const connected = await provider.isConnected();
    status[id] = {
      label: provider.label,
      freeTier: provider.freeTier,
      connected,
      remaining: quotaSummary[id]?.remaining ?? 0,
      cap: quotaSummary[id]?.cap ?? 0
    };
  }
  res.json(status);
});

app.post("/api/task", async (req, res) => {
  const { text } = req.body || {};
  if (!text || !text.trim()) {
    return res.status(400).json({ error: "Missing 'text' in request body" });
  }

  const taskId = crypto.randomUUID();
  tasks.set(taskId, { listeners: new Set(), log: [], done: false, result: null, error: null });

  // Respond immediately - routing itself can take a few seconds (it's a
  // real LLM call), so the client opens its SSE stream first and watches
  // the "routing" event arrive rather than waiting on this response.
  res.json({ taskId });

  runTask(taskId, text).catch((err) => {
    emit(taskId, "error", { message: err.message });
    emit(taskId, "done", { result: null });
    const t = tasks.get(taskId);
    t.done = true;
    t.error = err.message;
  });
});

async function runTask(taskId, text) {
  const quotaSummary = quota.summary();
  const status = {};
  for (const [id, provider] of Object.entries(PROVIDERS)) {
    status[id] = {
      connected: await provider.isConnected(),
      remaining: quotaSummary[id]?.remaining ?? 0
    };
  }

  const onRoutingLog = (line) => emit(taskId, "log", { line });
  const routing = await smartRouter.plan(text, status, PROVIDERS, onRoutingLog);

  emit(taskId, "routing", {
    leaderId: routing.leaderId,
    assignments: routing.assignments,
    reason: routing.reason,
    meta: routing.meta
  });

  if (!routing.leaderId) {
    emit(taskId, "error", { message: routing.reason });
    emit(taskId, "done", { result: null });
    const t = tasks.get(taskId);
    t.done = true;
    t.error = routing.reason;
    return;
  }

  await runOrchestration(taskId, routing);
}

async function runOrchestration(taskId, routing) {
  const onLog = (line) => emit(taskId, "log", { line });
  const results = [];

  for (const assignment of routing.assignments) {
    const provider = PROVIDERS[assignment.providerId];
    emit(taskId, "handoff", { providerId: assignment.providerId, role: assignment.role });
    try {
      const output = await provider.run(assignment.text, onLog);
      results.push({ providerId: assignment.providerId, role: assignment.role, output });
    } catch (err) {
      emit(taskId, "log", { line: `[${assignment.providerId}] failed: ${err.message}` });
      results.push({ providerId: assignment.providerId, role: assignment.role, output: null, error: err.message });
    }
  }

  const finalResult = results
    .map((r) => (r.output ? `## From ${r.providerId} (${r.role})\n\n${r.output}` : `## From ${r.providerId} (${r.role})\n\n_failed: ${r.error}_`))
    .join("\n\n---\n\n");

  const task = tasks.get(taskId);
  task.done = true;
  task.result = finalResult;
  emit(taskId, "done", { result: finalResult });
}

app.get("/api/task/:id/stream", (req, res) => {
  const task = tasks.get(req.params.id);
  if (!task) return res.status(404).end();

  res.set({
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive"
  });
  res.flushHeaders();

  // Replay anything that already happened before this listener connected.
  for (const { event, data } of task.log) {
    res.write(`event: ${event}\n`);
    res.write(`data: ${JSON.stringify(data)}\n\n`);
  }
  if (task.done) return res.end();

  task.listeners.add(res);
  req.on("close", () => task.listeners.delete(res));
});

const PORT = process.env.PORT || 8787;
app.listen(PORT, () => {
  console.log(`ai-orchestrator backend listening on :${PORT}`);
});
