import { InvocationError, InvocationErrorCode } from '@forge/events';
import { createProvider } from './services/ai/AIFactory.js';
import { AIError } from './services/ai/AIProvider.js';
import { writeCache } from './services/storage/cache.js';
import { completeJob, failJob } from './services/storage/jobStore.js';

const MAX_RETRIES = 3;
const IA_ERROR_CODE = 'IA_ERROR';
const IA_ERROR_MSG = 'AI service temporarily unavailable. Please try again in a few seconds.';

async function safeFailJob(jobId, code, message) {
  try {
    await failJob(jobId, { code, message });
  } catch (err) {
    console.error(`[${jobId}] failJob error: ${err.message}`);
  }
}

export async function handler(event) {
  let jobId;
  let retryError = null;

  try {
    const body = event.retryContext?.retryData || event.body;
    const retryCount = event.retryContext?.retryCount || 0;
    jobId = body.jobId;
    const { cacheKey, payload } = body;

    try {
      const provider = createProvider();
      const raw = await provider.structure(payload);
      const dto = await provider.adaptResponse(raw);
      await writeCache(cacheKey, dto);
      await completeJob(jobId, dto);
      return { statusCode: 200 };
    } catch (err) {
      const isAIError = err instanceof AIError;
      const isTransient = isAIError && err.transient;

      if (isTransient && retryCount < MAX_RETRIES) {
        const base = 1000 * Math.pow(2, retryCount);
        const jitter = Math.floor(Math.random() * 1000);
        console.error(`[${jobId}] Transient error (attempt ${retryCount + 1}/${MAX_RETRIES}): ${err.message}`);
        retryError = new InvocationError({
          retryAfter: base + jitter,
          retryReason: InvocationErrorCode.FUNCTION_RETRY_REQUEST,
          retryData: body,
        });
        throw retryError;
      }

      console.error(`[${jobId}] Permanent failure: ${err.message}`, err);
      await safeFailJob(jobId, IA_ERROR_CODE, IA_ERROR_MSG);
      return { statusCode: 200 };
    }
  } catch (uncaught) {
    if (retryError && uncaught === retryError) throw uncaught;

    console.error(`[${jobId || 'unknown'}] Uncaught error:`, uncaught);
    if (jobId) {
      await safeFailJob(jobId, IA_ERROR_CODE, IA_ERROR_MSG);
    }
    return { statusCode: 200 };
  }
}
