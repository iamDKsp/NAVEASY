#!/usr/bin/env node
/**
 * Ultra-fast, read-only Antigravity Lifecycle Hook forwarder for TelTech Tower.
 *
 * Reads the hook payload JSON from stdin, forwards it asynchronously to the local
 * TelTech Bridge (http://127.0.0.1:4180/hook) with a tight timeout, and ALWAYS
 * prints `{}` to stdout so it never alters permissions or blocks Antigravity.
 */
const HOOK_URL = process.env.TOWER_HOOK_URL || `http://127.0.0.1:${process.env.TOWER_HOOK_PORT || 4180}/hook`;

async function main() {
  let raw = "";
  try {
    for await (const chunk of process.stdin) {
      raw += chunk.toString("utf-8");
    }
  } catch {
    process.stdout.write("{}");
    return;
  }

  if (raw.trim()) {
    try {
      await fetch(HOOK_URL, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: raw,
        signal: AbortSignal.timeout(700),
      });
    } catch {
      // Silently ignore if the TelTech Bridge is not running
    }
  }

  process.stdout.write("{}");
}

main().catch(() => {
  process.stdout.write("{}");
});
