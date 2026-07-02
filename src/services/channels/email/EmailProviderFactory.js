import { MockEmailProvider } from './MockEmailProvider.js';
import { GraphEmailProvider } from './GraphEmailProvider.js';

const registry = {
  mock: () => new MockEmailProvider(),
  graph: () => new GraphEmailProvider(),
};

function createEmailProvider() {
  const key = (process.env.EMAIL_PROVIDER || 'mock').toLowerCase();
  const factory = registry[key];
  if (!factory) {
    throw new Error(`Unknown email provider: ${key}`);
  }
  return factory();
}

export { createEmailProvider };
