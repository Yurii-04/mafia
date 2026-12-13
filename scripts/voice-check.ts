/**
 * Checks the voice provider chosen by VOICE_PROVIDER (default fish).
 * Run: npm run voice:check (every persona with voice:check:all)
 */
const provider = process.env.VOICE_PROVIDER || "fish";
if (provider === "fish") await import("./voice-check-fish.ts");
else if (provider === "elevenlabs") await import("./voice-check-elevenlabs.ts");
else if (provider === "s2" || provider === "llama") await import("./voice-check-local.ts");
else {
  console.error(`✗ Nothing to check for VOICE_PROVIDER=${provider} (expected fish, elevenlabs, s2 or llama)`);
  process.exit(1);
}

export {};
