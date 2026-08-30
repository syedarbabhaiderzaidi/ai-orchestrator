// claude.js
// Claude has no automated free-tier path: Claude Code is excluded from the
// free Claude.ai plan entirely and requires Pro/Max or metered API credits.
// This adapter is intentionally a stub - it never auto-runs. It exists so the
// dashboard can show Claude as "manual only" and so the router never assigns
// it automated work while running free-tier-only.

const provider = {
  id: "claude",
  label: "Claude (manual - no free CLI path)",
  freeTier: false,

  async isConnected() {
    return false;
  },

  async run() {
    throw new Error(
      "Claude has no automated free-tier path. Use the free claude.ai chat " +
      "app manually and paste results back in, or add a Pro/Max subscription " +
      "or API credits to automate it."
    );
  }
};

module.exports = provider;
