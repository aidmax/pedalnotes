export const DEFAULT_SCAN_MODEL = "anthropic/claude-haiku-5.5";

// Vision-capable OpenRouter models offered for the environment photo scan.
// Labels use tiers rather than prices, which drift.
export const SCAN_MODELS: ReadonlyArray<{ id: string; label: string }> = [
  { id: DEFAULT_SCAN_MODEL, label: "Claude Haiku 5.5 (default)" },
  { id: "openai/gpt-5-nano", label: "GPT-5 Nano (cheapest)" },
  { id: "qwen/qwen3.5-flash-02-23", label: "Qwen 3.5 Flash (cheapest)" },
  { id: "google/gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite (step up)" },
  { id: "anthropic/claude-sonnet-5.5", label: "Claude Sonnet 5.5 (strongest)" },
];
