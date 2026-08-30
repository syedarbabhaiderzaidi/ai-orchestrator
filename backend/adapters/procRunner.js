// procRunner.js
// Shared helper for spawning a CLI, streaming its stdout line-by-line to a
// callback, and resolving with the full combined output (or rejecting on a
// non-zero exit / timeout).

const { spawn } = require("child_process");

function runCommand(command, args, { onLog, timeoutMs = 120000, cwd } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, { cwd, shell: false });
    let out = "";
    let errOut = "";
    let settled = false;

    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      child.kill("SIGKILL");
      reject(new Error(`${command} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on("data", (chunk) => {
      const text = chunk.toString();
      out += text;
      if (onLog) {
        text.split("\n").filter(Boolean).forEach((line) => onLog(line));
      }
    });

    child.stderr.on("data", (chunk) => {
      errOut += chunk.toString();
    });

    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });

    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) resolve(out.trim());
      else reject(new Error(`${command} exited with code ${code}: ${errOut.trim() || out.trim()}`));
    });
  });
}

// Quick health check with a short timeout - used only to answer "is this CLI
// installed and logged in", not to run real work.
function checkCommand(command, args, timeoutMs = 8000) {
  return runCommand(command, args, { timeoutMs })
    .then(() => true)
    .catch(() => false);
}

module.exports = { runCommand, checkCommand };
