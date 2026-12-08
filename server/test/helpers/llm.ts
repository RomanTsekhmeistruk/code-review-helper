import { MockLLMProvider } from '../../src/adapters/mocks.js';
import type { LLMProvider } from '@devdigest/shared';

/** Schema name the PR intent classifier sends (src/modules/intent/constants.ts). */
const INTENT_SCHEMA_NAME = 'IntentClassification';

const INTENT_FIXTURE = {
  summary: 'Mock intent.',
  in_scope: [],
  out_of_scope: [],
  risk_areas: [],
  confidence: 0.9,
  missing_context: [],
};

/**
 * `llm` overrides for tests that trigger a review run. ReviewRunExecutor calls
 * `container.intent.ensureFresh` first, whose default provider is OpenRouter; with
 * no `openrouter` override the container falls back to LocalSecretsProvider
 * (~/.devdigest/secrets.json) and makes a REAL paid call when the developer has a key.
 * This always injects a mocked openrouter so tests never touch the network.
 */
export function reviewRunLlm(
  provider: 'openai' | 'anthropic',
  structured: unknown,
): Partial<Record<'openai' | 'anthropic' | 'openrouter', LLMProvider>> {
  return {
    [provider]: new MockLLMProvider(provider, { structured }),
    openrouter: new MockLLMProvider('openai', {
      structuredBySchema: { [INTENT_SCHEMA_NAME]: INTENT_FIXTURE },
    }),
  };
}
