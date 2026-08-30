// gemini.js
// Adapter for Google's Antigravity CLI (command `agy`), the successor to the
// old consumer Gemini CLI, which Google shut down for individual accounts on
// June 18, 2026. Installed with:
//   curl -fsSL https://antigravity.google/cli/install.sh | bash
// First run (`agy` with no args) triggers an interactive Google Sign-In -
// that has to happen once, by hand, before this adapter can use it.
// Headless usage is `agy -p "<prompt>" --output-format text` (confirmed
// against current docs, Aug 2026) - re-check `agy --help` if flags drift.

const fs = require("fs");
const os = require("os");
const path = require("path");
const { runCommand } = require("./procRunner");
const quota = require("../quota");

const CLI_BIN = process.env.GEMINI_CLI_BIN || "agy";
// agy reuses the old Gemini CLI's config home. Exact credential filename
// isn't published, so this checks for the config directory itself - a loose
// proxy for "signed in at least once". Override if your setup differs.
const CONFIG_DIR = process.env.GEMINI_CONFIG_DIR || path.join(os.homedir(), ".gemini", "antigravity-cli");

const provider = {
  id: "gemini",
  label: "Gemini (Antigravity CLI)",
  freeTier: true,

  async isConnected() {
    return fs.existsSync(CONFIG_DIR);
  },

  async run(prompt, onLog) {
    if (quota.remaining("gemini") <= 0) {
      throw new Error("Gemini daily free-tier request cap reached for today");
    }
    onLog(`[gemini] starting: ${prompt.slice(0, 80)}${prompt.length > 80 ? "..." : ""}`);
    const output = await runCommand(CLI_BIN, ["-p", prompt, "--output-format", "text"], {
      onLog: (line) => onLog(`[gemini] ${line}`),
      timeoutMs: 180000
    });
    quota.increment("gemini");
    return output;
  }
};

module.exports = provider;
