import { describe, expect, it } from 'vitest';
import { createApiServer } from './app.ts';
import type { ApiConfig } from './config.ts';
import { MockProvider } from './mockProvider.ts';
import type { AiProvider } from './provider.ts';
import { ApiError } from './errors.ts';
import type { SyncStore } from './syncStore.ts';

const base: ApiConfig = {
  provider: 'mock',
  apiKey: '',
  baseUrl: 'https://example.invalid/compatible-mode/v1',
  model: 'mock-model',
  host: '127.0.0.1',
  port: 0,
  timeoutMs: 1_000,
  rateLimitMax: 100,
  rateLimitWindowMs: 60_000,
  maxConcurrent: 2,
  dailyRequestLimit: 100,
  dailyTokenLimit: 100_000,
  allowedOrigins: ['http://localhost:5173'],
  accessToken: '',
  mockLatencyMs: 0,
  maxOutputTokens: 1_000,
  jsonMode: true,
  thinking: 'disabled',
  syncToken: '',
  syncStorePath: '.sync/test-snapshot.json'
};

async function start(
  overrides: Partial<ApiConfig> = {},
  provider: AiProvider = new MockProvider({ mockLatencyMs: 0 }),
  deps: { syncStore?: SyncStore } = {}
) {
  const server = createApiServer({ ...base, ...overrides }, { provider, log: () => undefined, ...deps });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    close: () => new Promise<void>(resolve => { server.close(() => resolve()); })
  };
}

function memorySyncStore(): SyncStore {
  let text: string | null = null;
  return {
    driver: () => 'file',
    async read() {
      return text ? { text, updatedAt: '2026-11-16T00:00:00.000Z' } : null;
    },
    async write(value) {
      text = value;
      return { bytes: Buffer.byteLength(value), updatedAt: '2026-11-16T00:00:00.000Z' };
    }
  };
}

const snapshot = {
  app: 'EnglishLearn',
  version: 5,
  exportedAt: '2026-11-16T00:00:00.000Z',
  data: { courses: [], answers: [], mistakes: [], studyDays: [], historyDays: [], aiUsage: [], pendingAi: [], wordReviews: [], settings: [] }
};

function post(url: string, path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(`${url}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body)
  });
}

describe('device sync', () => {
  it('is disabled until a sync token is configured', async () => {
    const app = await start({}, new MockProvider({ mockLatencyMs: 0 }), { syncStore: memorySyncStore() });
    try {
      const response = await fetch(`${app.url}/api/sync`, { headers: { 'X-Sync-Token': 'x' } });
      expect(response.status).toBe(501);
      expect((await response.json() as { error: { code: string } }).error.code).toBe('SYNC_DISABLED');
    } finally {
      await app.close();
    }
  });

  it('rejects a wrong token and round-trips a snapshot', async () => {
    const store = memorySyncStore();
    const app = await start({ syncToken: 'sync-secret' }, new MockProvider({ mockLatencyMs: 0 }), { syncStore: store });
    try {
      const denied = await fetch(`${app.url}/api/sync`, { headers: { 'X-Sync-Token': 'wrong' } });
      expect(denied.status).toBe(401);

      const empty = await fetch(`${app.url}/api/sync`, { headers: { 'X-Sync-Token': 'sync-secret' } });
      expect(empty.status).toBe(404);

      const upload = await post(app.url, '/api/sync', snapshot, { 'X-Sync-Token': 'sync-secret' });
      expect(upload.status).toBe(200);
      const saved = await upload.json() as { ok: boolean; bytes: number };
      expect(saved.ok).toBe(true);
      expect(saved.bytes).toBeGreaterThan(0);

      const download = await fetch(`${app.url}/api/sync`, { headers: { 'X-Sync-Token': 'sync-secret' } });
      expect(download.status).toBe(200);
      expect(await download.json()).toEqual(snapshot);
    } finally {
      await app.close();
    }
  });

  it('reports storage failures with a readable code', async () => {
    const failing: SyncStore = {
      driver: () => 'oss',
      async read() { throw new Error('OSS 读取失败（403）'); },
      async write() { throw new Error('OSS 写入失败（403）'); }
    };
    const app = await start({ syncToken: 'sync-secret' }, new MockProvider({ mockLatencyMs: 0 }), { syncStore: failing });
    try {
      const upload = await post(app.url, '/api/sync', snapshot, { 'X-Sync-Token': 'sync-secret' });
      expect(upload.status).toBe(502);
      const payload = await upload.json() as { error: { code: string; message: string } };
      expect(payload.error.code).toBe('SYNC_STORAGE_ERROR');
      expect(payload.error.message).toContain('403');

      const download = await fetch(`${app.url}/api/sync`, { headers: { 'X-Sync-Token': 'sync-secret' } });
      expect(download.status).toBe(502);
    } finally {
      await app.close();
    }
  });

  it('rejects files that are not an app backup', async () => {
    const app = await start({ syncToken: 'sync-secret' }, new MockProvider({ mockLatencyMs: 0 }), { syncStore: memorySyncStore() });
    try {
      const response = await post(app.url, '/api/sync', { hello: 'world' }, { 'X-Sync-Token': 'sync-secret' });
      expect(response.status).toBe(400);
      const payload = await response.json() as { error: { code: string } };
      expect(payload.error.code).toBe('INVALID_REQUEST');
    } finally {
      await app.close();
    }
  });

  it('refuses to overwrite a newer snapshot when a version is supplied', async () => {
    let version = 1;
    const store: SyncStore = {
      driver: () => 'file',
      async read() {
        return { text: JSON.stringify(snapshot), updatedAt: `v${version}` };
      },
      async write(value) {
        version += 1;
        return { bytes: Buffer.byteLength(value), updatedAt: `v${version}` };
      }
    };
    const app = await start({ syncToken: 'sync-secret' }, new MockProvider({ mockLatencyMs: 0 }), { syncStore: store });
    try {
      const first = await post(app.url, '/api/sync', snapshot, { 'X-Sync-Token': 'sync-secret' });
      expect(first.status).toBe(200);
      // 带的是当前版本：允许写入
      const fresh = await post(app.url, '/api/sync', snapshot, { 'X-Sync-Token': 'sync-secret', 'X-Expected-Updated-At': 'v2' });
      expect(fresh.status).toBe(200);
      // 云端已被别的设备推进到 v3：旧版本上传必须拒绝，避免覆盖新数据
      const stale = await post(app.url, '/api/sync', snapshot, { 'X-Sync-Token': 'sync-secret', 'X-Expected-Updated-At': 'v2' });
      expect(stale.status).toBe(409);
      expect((await stale.json() as { error: { code: string } }).error.code).toBe('SYNC_CONFLICT');
      // 不带版本视为用户确认覆盖（兼容旧客户端）
      const force = await post(app.url, '/api/sync', snapshot, { 'X-Sync-Token': 'sync-secret' });
      expect(force.status).toBe(200);
    } finally {
      await app.close();
    }
  });
});

describe('AI proxy', () => {
  it('reports health and usage', async () => {
    const app = await start();
    try {
      const response = await fetch(`${app.url}/health`);
      const payload = await response.json() as { ok: boolean; provider: string; usage: { requests: number } };
      expect(response.status).toBe(200);
      expect(payload.ok).toBe(true);
      expect(payload.provider).toBe('mock');
      expect(payload.usage.requests).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('generates a structurally valid course', async () => {
    const app = await start();
    try {
      const response = await post(app.url, '/api/course/generate', { number: 3, topic: 'travel plans', level: 'B1' });
      const payload = await response.json() as {
        data: { words: unknown[]; grammarQuestions: unknown[]; readingQuestions: { kind: string }[]; reviewQuestions: unknown[] };
        meta: { provider: string; cached: boolean };
        usage: { inputTokens: number };
      };
      expect(response.status).toBe(200);
      expect(payload.meta).toEqual({ provider: 'mock', cached: false });
      expect(payload.data.words).toHaveLength(20);
      expect(payload.data.grammarQuestions).toHaveLength(5);
      expect(payload.data.readingQuestions.map(question => question.kind)).toEqual(['choice', 'choice', 'choice', 'choice', 'choice']);
      expect(payload.data.reviewQuestions).toHaveLength(8);
      expect(payload.usage.inputTokens).toBe(0);
    } finally {
      await app.close();
    }
  });

  it('puts review words into the course and drops mastered words', async () => {
    const app = await start();
    try {
      const response = await post(app.url, '/api/course/generate', {
        number: 4,
        topic: 'study habits',
        level: 'B1',
        reviewTerms: ['commute'],
        excludeTerms: ['habit']
      });
      const payload = await response.json() as { data: { words: { term: string }[] } };
      expect(response.status).toBe(200);
      const terms = payload.data.words.map(word => word.term.toLowerCase());
      // 复习词必须进课，已掌握的词必须剔除
      expect(terms).toContain('commute');
      expect(terms).not.toContain('habit');
    } finally {
      await app.close();
    }
  });

  it('still generates a course when only mastered words are excluded', async () => {
    const app = await start();
    try {
      const response = await post(app.url, '/api/course/generate', {
        number: 5,
        topic: 'study habits',
        level: 'B1',
        excludeTerms: ['habit', 'plan', 'notes', 'goal', 'review']
      });
      const payload = await response.json() as { data: { words: { term: string }[] } };
      expect(response.status).toBe(200);
      const terms = payload.data.words.map(word => word.term.toLowerCase());
      // 没有复习词时也要能出课：剔除已掌握词后仍要够一节完整的词量
      for (const term of ['habit', 'plan', 'notes', 'goal', 'review']) expect(terms).not.toContain(term);
      expect(terms.length).toBeGreaterThanOrEqual(10);
    } finally {
      await app.close();
    }
  });

  it('rejects AI requests without the configured access token', async () => {
    const app = await start({ accessToken: 'secret-token' });
    try {
      const health = await fetch(`${app.url}/health`);
      expect(health.status).toBe(200);
      expect((await health.json() as { authRequired: boolean }).authRequired).toBe(true);

      const denied = await post(app.url, '/api/tutor', { question: 'How are you?' });
      expect(denied.status).toBe(401);
      expect((await denied.json() as { error: { code: string } }).error.code).toBe('UNAUTHORIZED');

      const allowed = await post(app.url, '/api/tutor', { question: 'How are you?' }, { 'X-Access-Token': 'secret-token' });
      expect(allowed.status).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('generates a ten-unit learning plan', async () => {
    const app = await start();
    try {
      const response = await post(app.url, '/api/plan', {
        startNumber: 32,
        startLevel: 'senior',
        targetLevel: 'cet4',
        learned: []
      });
      const payload = await response.json() as { data: { units: { topic: string }[] } };
      expect(response.status).toBe(200);
      expect(payload.data.units).toHaveLength(10);
      expect(payload.data.units[0].topic.length).toBeGreaterThan(0);
    } finally {
      await app.close();
    }
  });

  it('rejects an invalid request body', async () => {
    const app = await start();
    try {
      const response = await post(app.url, '/api/course/generate', { number: 0, topic: '' });
      const payload = await response.json() as { error: { code: string } };
      expect(response.status).toBe(400);
      expect(payload.error.code).toBe('INVALID_REQUEST');
    } finally {
      await app.close();
    }
  });

  it('blocks a foreign origin', async () => {
    const app = await start();
    try {
      const response = await post(app.url, '/api/tutor', { question: 'why' }, { Origin: 'https://evil.example' });
      expect(response.status).toBe(403);
      expect(await response.text()).toContain('ORIGIN_NOT_ALLOWED');
    } finally {
      await app.close();
    }
  });

  it('serves the same response for a repeated idempotency key', async () => {
    const app = await start();
    try {
      const first = await post(app.url, '/api/grade', {
        prompt: '翻译：他迟到了。',
        reference: '他迟到了。',
        answer: '他迟到了。'
      }, { 'Idempotency-Key': 'lesson-3-grade-1' });
      const second = await post(app.url, '/api/grade', {
        prompt: '翻译：他迟到了。',
        reference: '他迟到了。',
        answer: '他迟到了。'
      }, { 'Idempotency-Key': 'lesson-3-grade-1' });
      const firstPayload = await first.json() as { data: unknown; meta: { cached: boolean } };
      const secondPayload = await second.json() as { data: unknown; meta: { cached: boolean } };
      expect(firstPayload.meta.cached).toBe(false);
      expect(secondPayload.meta.cached).toBe(true);
      expect(secondPayload.data).toEqual(firstPayload.data);
    } finally {
      await app.close();
    }
  });

  it('does not reuse an idempotency key across endpoints', async () => {
    const app = await start();
    try {
      const grade = await post(app.url, '/api/grade', { prompt: 'p', reference: 'r', answer: 'a' }, { 'Idempotency-Key': 'shared-key' });
      const tutor = await post(app.url, '/api/tutor', { question: 'hi' }, { 'Idempotency-Key': 'shared-key' });
      const gradePayload = await grade.json() as { data: { status?: string } };
      const tutorPayload = await tutor.json() as { data: { answer?: string }; meta: { cached: boolean } };
      expect(gradePayload.data.status).toBeTruthy();
      // 同一个 key 落到另一个接口时不能复用批改结果
      expect(tutorPayload.data.answer).toBeTruthy();
      expect(tutorPayload.meta.cached).toBe(false);
    } finally {
      await app.close();
    }
  });

  it('rate limits requests above the window limit', async () => {
    const app = await start({ rateLimitMax: 2 });
    try {
      const body = { prompt: 'p', reference: 'r', answer: 'a' };
      expect((await post(app.url, '/api/grade', body)).status).toBe(200);
      expect((await post(app.url, '/api/grade', body)).status).toBe(200);
      const third = await post(app.url, '/api/grade', body);
      expect(third.status).toBe(429);
      expect((await third.json() as { error: { code: string } }).error.code).toBe('RATE_LIMITED');
    } finally {
      await app.close();
    }
  });

  it('enforces the daily request budget', async () => {
    const app = await start({ dailyRequestLimit: 1 });
    try {
      const body = { question: 'why' };
      expect((await post(app.url, '/api/tutor', body)).status).toBe(200);
      const second = await post(app.url, '/api/tutor', body);
      expect(second.status).toBe(402);
      expect((await second.json() as { error: { code: string } }).error.code).toBe('BUDGET_EXCEEDED');
    } finally {
      await app.close();
    }
  });

  it('rejects oversized payloads', async () => {
    const app = await start();
    try {
      const big = { question: 'x'.repeat(70_000) };
      const response = await post(app.url, '/api/tutor', big);
      expect(response.status).toBe(413);
    } finally {
      await app.close();
    }
  });

  it('returns a timeout instead of hanging', async () => {
    const hanging: AiProvider = {
      generateCourse: (_request, signal) => new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new Error('aborted')));
      }),
      grade: async () => { throw new ApiError('AI_UNAVAILABLE'); },
      tutor: async () => { throw new ApiError('AI_UNAVAILABLE'); },
      generateDrill: async () => { throw new ApiError('AI_UNAVAILABLE'); },
      generatePlan: async () => { throw new ApiError('AI_UNAVAILABLE'); }
    };
    const app = await start({ timeoutMs: 50 }, hanging);
    try {
      const response = await post(app.url, '/api/course/generate', { number: 1, topic: 'timeouts' });
      expect(response.status).toBe(504);
      expect((await response.json() as { error: { code: string } }).error.code).toBe('AI_TIMEOUT');
    } finally {
      await app.close();
    }
  });

  it('grades and answers through the mock provider', async () => {
    const app = await start();
    try {
      const grade = await post(app.url, '/api/grade', { prompt: '译成中文', reference: '他迟到了。', answer: '他迟到了。' });
      const gradePayload = await grade.json() as { data: { status: string; feedback: string } };
      expect(gradePayload.data.status).toBe('correct');

      const tutor = await post(app.url, '/api/tutor', { question: '一般现在时怎么用？' });
      const tutorPayload = await tutor.json() as { data: { answer: string } };
      expect(tutorPayload.data.answer).toContain('模拟');
    } finally {
      await app.close();
    }
  });

  it('generates one review drill', async () => {
    const app = await start();
    try {
      const response = await post(app.url, '/api/drill', { label: '一般现在时：第三人称单数' });
      const payload = await response.json() as {
        data: { prompt: string; options: { id: string; label: string }[]; answerId: string; explanation: string };
      };
      expect(response.status).toBe(200);
      expect(payload.data.options).toHaveLength(4);
      expect(payload.data.options.some(option => option.id === payload.data.answerId)).toBe(true);
      expect(payload.data.explanation).toContain('模拟');

      const invalid = await post(app.url, '/api/drill', { label: '' });
      expect(invalid.status).toBe(400);
    } finally {
      await app.close();
    }
  });
});
