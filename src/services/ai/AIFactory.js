import { GeminiProvider } from './GeminiProvider.js';
import { CopilotProvider } from './CopilotProvider.js';
import { AIError } from './AIProvider.js';

function createProvider() {
  const provider = (process.env.AI_PROVIDER || 'gemini').toLowerCase();

  if (provider === 'gemini') {
    return new GeminiProvider({
      apiKey: process.env.GEMINI_API_KEY,
      model: process.env.GEMINI_MODEL,
    });
  }

  if (provider === 'copilot') {
    return new CopilotProvider({
      endpoint: process.env.COPILOT_ENDPOINT,
      apiKey: process.env.COPILOT_API_KEY,
      model: process.env.COPILOT_MODEL,
    });
  }

  throw new AIError(`Unknown AI provider: ${provider}`, {
    transient: false,
    code: 'CONFIG',
  });
}

export { createProvider };
