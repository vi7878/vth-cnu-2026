import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// Separate file on purpose: keeps these tests independent from main.test.js.

describe('prewarmCloudServices (GET /api/v1/health warm-up)', () => {
    beforeEach(() => {
        // main.js wires page elements on import; start from an empty DOM so re-importing is side-effect free.
        document.body.innerHTML = '';
    });

    afterEach(() => {
        vi.unstubAllEnvs();
        vi.unstubAllGlobals();
        vi.resetModules();
    });

    async function loadMainWithEnv(rosterUrl, analyticsUrl) {
        vi.resetModules();
        vi.stubEnv('VITE_ROSTER_SERVICE_URL', rosterUrl);
        vi.stubEnv('VITE_ANALYTICS_SERVICE_URL', analyticsUrl);
        return import('./main.js');
    }

    it('GIVEN cloud URLs THEN pings /api/v1/health of roster and analytics services', async () => {
        const fetchMock = vi.fn().mockResolvedValue({ ok: true, status: 200 });
        vi.stubGlobal('fetch', fetchMock);
        const { prewarmCloudServices } = await loadMainWithEnv('https://roster.example.run.app', 'https://analytics.example.run.app');
        fetchMock.mockClear();

        prewarmCloudServices();

        expect(fetchMock).toHaveBeenCalledTimes(2);
        expect(fetchMock).toHaveBeenCalledWith('https://roster.example.run.app/api/v1/health');
        expect(fetchMock).toHaveBeenCalledWith('https://analytics.example.run.app/api/v1/health');
    });

    it('GIVEN mock mode THEN no network calls are made', async () => {
        const fetchMock = vi.fn();
        vi.stubGlobal('fetch', fetchMock);
        const { prewarmCloudServices } = await loadMainWithEnv('mock', 'mock');
        fetchMock.mockClear();

        prewarmCloudServices();

        expect(fetchMock).not.toHaveBeenCalled();
    });

    it('GIVEN a failing health call THEN the error is swallowed (fire-and-forget)', async () => {
        const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
        vi.stubGlobal('fetch', fetchMock);
        const { prewarmCloudServices } = await loadMainWithEnv('https://roster.example.run.app', 'https://analytics.example.run.app');
        fetchMock.mockClear();

        expect(() => prewarmCloudServices()).not.toThrow();
        await Promise.resolve();
    });
});
