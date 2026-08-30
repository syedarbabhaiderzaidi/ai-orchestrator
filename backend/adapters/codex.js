// codex.js
// Adapter for OpenAI's Codex CLI, installed with `npm install -g @openai/codex`
// and signed in with `codex login` (a ChatGPT account - Free, Go, Plus, Pro,
// Business, Edu, and Enterprise all include Codex per OpenAI's help center;
// usage allowance varies sharply by plan). `codex exec` is the confirmed
// non-interactive entry point (OpenAI docs, checked Aug 2026). Re-verify with
// `codex exec --help` if behavior seems off - this tool ships releases often.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { runCommand } = require("./procRunner");
const quota = require("../quota");

const CLI_BIN = process.env.CODEX_CLI_BIN || "codex";
// codex login stores its session here (per OpenAI's own OAuth tooling docs).
const AUTH_FILE = process.env.CODEX_AUTH_FILE || path.join(os.homedir(), ".codex", "auth.json");
// codex exec requires a git repo by default; point it at a scratch repo, or
// pass --skip-git-repo-check if you'd rather not maintain one.
const WORKDIR = process.env.CODEX_WORKDIR || process.cwd();
const SANDBOX = process.env.CODEX_SANDBOX || "workspace-write";

const provider = {
  id: "codex",
  label: "Codex CLI (ChatGPT login)",
  freeTier: true,

  async isConnected() {
    return fs.existsSync(AUTH_FILE);
  },

  async run(prompt, onLog) {
    if (quota.remaining("codex") <= 0) {
      throw new Error("Codex daily free-tier request cap reached for today");
    }
    onLog(`[codex] starting: ${prompt.slice(0, 80)}${prompt.length > 80 ? "..." : ""}`);
    const args = [
      "exec",
      "--sandbox", SANDBOX,
      "--ask-for-approval", "never",
      "--skip-git-repo-check",
      prompt
    ];
    const output = await runCommand(CLI_BIN, args, {
      cwd: WORKDIR,
      onLog: (line) => onLog(`[codex] ${line}`),
      timeoutMs: 180000
    });
    quota.increment("codex");
    return output;
  }
};

module.exports = provider;
