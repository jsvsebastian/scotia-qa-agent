import { EmailProvider } from './EmailProvider.js';

class MockEmailProvider extends EmailProvider {
  constructor() {
    super('MockEmail');
  }

  async send({ from, to, subject, html, text, replyTo }) {
    console.log(JSON.stringify({
      event: 'EMAIL_MOCK_SENT',
      from,
      to,
      subject,
      html,
      text,
      replyTo: replyTo || null,
      bodyPreview: (text || '').slice(0, 1000),
    }));
    return { ok: true, providerResult: { mocked: true } };
  }
}

export { MockEmailProvider };
