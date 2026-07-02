import { kvs } from '@forge/kvs';
import { STATES } from '../IncidentDTO.js';

const TTL_MS = 30 * 60 * 1000;

async function createJob(jobId) {
  await kvs.set(`job:${jobId}`, {
    state: STATES.PENDING,
    data: null,
    error: null,
    expiresAt: Date.now() + TTL_MS,
  });
}

async function getJob(jobId) {
  const job = await kvs.get(`job:${jobId}`);
  if (!job) return null;

  if (job.expiresAt && Date.now() > job.expiresAt) {
    await kvs.delete(`job:${jobId}`);
    return null;
  }

  return job;
}

async function completeJob(jobId, data) {
  const job = await kvs.get(`job:${jobId}`);
  if (!job) return;

  await kvs.set(`job:${jobId}`, {
    ...job,
    state: STATES.DONE,
    data,
  });
}

async function failJob(jobId, error) {
  const job = await kvs.get(`job:${jobId}`);
  if (!job) return;

  await kvs.set(`job:${jobId}`, {
    ...job,
    state: STATES.ERROR,
    error: { code: error.code, message: error.message },
  });
}

export { createJob, getJob, completeJob, failJob };
