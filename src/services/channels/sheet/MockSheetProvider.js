import { SheetProvider } from './SheetProvider.js';

class MockSheetProvider extends SheetProvider {
  constructor() {
    super('MockSheet');
  }

  async appendRow(record) {
    console.log('SHEET_MOCK_APPEND', { record });
    return { ok: true, providerResult: { mocked: true } };
  }
}

export { MockSheetProvider };
