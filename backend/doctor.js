// doctor.js
// One command to run after every Codespace restart (or any time something
// seems off) - checks both CLIs are installed, checks that a saved login
// session exists, and confirms the flags this project relies on still exist
// in --help output, WITHOUT spending any of today's free-tier quota. Doesn't
// call codex exec / agy -p for real, since that would burn a real request
// just to check plumbing.

const { checkCommand, runCommand } = require("./adapters/procRunner");
const fs = require("fs");
const os = require("os");
const path = require("path");

const CODEX_BIN = process.env.CODEX_CLI_BIN || "codex";
const CODEX_AUTH_FILE = process.env.CODEX_AUTH_FILE || path.join(os.homedir(), ".codex", "auth.json");

const GEMINI_BIN = process.env.GEMINI_CLI_BIN || "agy";
const GEMINI_CONFIG_DIR = process.env.GEMINI_CONFIG_DIR || path.join(os.homedir(), ".gemini", "antigravity-cli");

const results = [];

function record(name, ok, detail) {
  results.push({ name, ok, detail });
}

async function helpMentions(bin, args, needle) {
  try {
    const out = await runCommand(bin, args, { timeoutMs: 8000 });
    return out.includes(needle);
  } catch (err) {
    // Some CLIs print help text and still exit non-zero; runCommand rejects
    // on non-zero exit, so fall back to checking the error's captured output.
    return typeof err.message === "string" && err.message.includes(needle);
  }
}

async function main() {
  // --- Codex ---
  const codexInstalled = await checkCommand(CODEX_BIN, ["--version"]);
  record("Codex CLI installed", codexInstalled, codexInstalled ? null : `run: npm install -g @openai/codex`);

  const codexAuthed = fs.existsSync(CODEX_AUTH_FILE);
  record("Codex logged in", codexAuthed, codexAuthed ? null : `run: codex login`);

  if (codexInstalled) {
    const execFlagsOk = await helpMentions(CODEX_BIN, ["exec", "--help"], "--sandbox");
    record("Codex 'exec --sandbox' flag present", execFlagsOk, execFlagsOk ? null : "flags may have changed - check `codex exec --help` and update adapters/codex.js");
  }

  // --- Gemini / Antigravity ---
  const geminiInstalled = await checkCommand(GEMINI_BIN, ["--version"]);
  record("Antigravity CLI (agy) installed", geminiInstalled, geminiInstalled ? null : `run: curl -fsSL https://antigravity.google/cli/install.sh | bash`);

  const geminiAuthed = fs.existsSync(GEMINI_CONFIG_DIR);
  record("Antigravity CLI logged in", geminiAuthed, geminiAuthed ? null : `run: agy   (no args, first run signs you in)`);

  if (geminiInstalled) {
    const pFlagOk = await helpMentions(GEMINI_BIN, ["--help"], "-p");
    record("Antigravity '-p' headless flag present", pFlagOk, pFlagOk ? null : "flags may have changed - check `agy --help` and update adapters/gemini.js");
  }

  // --- Report ---
  console.log("\nRelay doctor\n" + "=".repeat(40));
  let allOk = true;
  for (const r of results) {
    console.log(`${r.ok ? "✓" : "✗"} ${r.name}`);
    if (!r.ok) {
      allOk = false;
      console.log(`   -> ${r.detail}`);
    }
  }
  console.log("=".repeat(40));
  console.log(allOk ? "All checks passed. Run: npm start" : "Fix the items above, then re-run: npm run doctor");
  process.exit(allOk ? 0 : 1);
}

main();
