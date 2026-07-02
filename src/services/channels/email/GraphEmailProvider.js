import { fetch } from '@forge/api';
import { EmailProvider } from './EmailProvider.js';

const TOKEN_ENDPOINT_BASE = 'https://login.microsoftonline.com';
const GRAPH_API_BASE = 'https://graph.microsoft.com/v1.0';
const TOKEN_REFRESH_MARGIN_MS = 60_000;

// Module-level so the token survives across invocations within the same
// warm Forge function container (factory creates a fresh instance per call).
let cachedToken = null;
let cachedTokenExpiresAt = 0;

class GraphEmailProvider extends EmailProvider {
  constructor() {
    super('GraphEmail');
    this.tenantId = process.env.GRAPH_TENANT_ID;
    this.clientId = process.env.GRAPH_CLIENT_ID;
    this.clientSecret = process.env.GRAPH_CLIENT_SECRET;
    this.senderMailbox = process.env.GRAPH_SENDER_MAILBOX;
  }

  async _getAccessToken() {
    const now = Date.now();
    if (cachedToken && now < cachedTokenExpiresAt - TOKEN_REFRESH_MARGIN_MS) {
      return { ok: true, token: cachedToken };
    }

    const form = new URLSearchParams({
      client_id: this.clientId || '',
      client_secret: this.clientSecret || '',
      scope: 'https://graph.microsoft.com/.default',
      grant_type: 'client_credentials',
    });

    let res;
    try {
      res = await fetch(`${TOKEN_ENDPOINT_BASE}/${this.tenantId}/oauth2/v2.0/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
    } catch (err) {
      console.error('GraphEmailProvider token request failed', err.message || err);
      return { ok: false, error: 'Graph auth failed: network error' };
    }

    if (!res.ok) {
      console.error('GraphEmailProvider token request failed with status', res.status);
      return { ok: false, error: `Graph auth failed: ${res.status}` };
    }

    const data = await res.json();
    cachedToken = data.access_token;
    cachedTokenExpiresAt = now + (Number(data.expires_in) || 0) * 1000;
    return { ok: true, token: cachedToken };
  }

  async send({ from: _from, to, subject, html, text: _text, replyTo }) {
    try {
      const tokenResult = await this._getAccessToken();
      if (!tokenResult.ok) {
        return { ok: false, error: tokenResult.error };
      }

      const message = {
        subject,
        body: { contentType: 'HTML', content: html },
        toRecipients: (to || []).map((address) => ({ emailAddress: { address } })),
        replyTo: replyTo ? [{ emailAddress: { address: replyTo } }] : [],
      };

      const res = await fetch(
        `${GRAPH_API_BASE}/users/${encodeURIComponent(this.senderMailbox)}/sendMail`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${tokenResult.token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ message, saveToSentItems: true }),
        }
      );

      if (res.status === 202) {
        return { ok: true, providerResult: { graph: true } };
      }

      const bodyText = await res.text().catch(() => '');
      const safeBody = bodyText.slice(0, 300);
      console.error('GraphEmailProvider sendMail failed', res.status, safeBody);
      return { ok: false, error: `Graph sendMail failed: ${res.status} ${safeBody}` };
    } catch (err) {
      console.error('GraphEmailProvider.send error', err.message || err);
      return { ok: false, error: 'An unexpected error occurred while sending via Graph.' };
    }
  }
}

export { GraphEmailProvider };
