import { MockSheetProvider } from './MockSheetProvider.js';
import { ConfluenceSheetProvider } from './ConfluenceSheetProvider.js';

const registry = {
  mock: () => new MockSheetProvider(),
  confluence: () => new ConfluenceSheetProvider(),
};

function get() {
  const key = (process.env.SHEET_PROVIDER || 'mock').toLowerCase();
  const factory = registry[key];
  if (!factory) {
    throw new Error(`Unknown sheet provider: ${key}`);
  }
  return factory();
}

const SheetProviderFactory = { get };

export { SheetProviderFactory };
