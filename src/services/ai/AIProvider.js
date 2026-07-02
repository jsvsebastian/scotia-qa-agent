class AIError extends Error {
  constructor(message, { transient = false, code = 'AI_ERROR', detail = '' } = {}) {
    super(message);
    this.name = 'AIError';
    this.transient = transient;
    this.code = code;
    this.detail = detail;
  }
}

class AIProvider {
  constructor(name) {
    this.name = name;
  }

  async structure(_payload) {
    throw new AIError('structure() not implemented', { transient: false });
  }

  async adaptResponse(_raw) {
    throw new AIError('adaptResponse() not implemented', { transient: false });
  }

  static sanitize(text, max = 6000) {
    if (typeof text !== 'string') return '';
    return text
      .normalize('NFC')
      .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
      .replace(/```/g, '')
      .replace(/\s{3,}/g, '  ')
      .trim()
      .slice(0, max);
  }
}

export { AIError, AIProvider };
