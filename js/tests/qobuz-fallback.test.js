import { afterEach, describe, expect, it, vi } from 'vitest';
import { getQobuzStream, isQobuzId } from '../qobuz-fallback.js';

const settings = { getInstances: async () => [{ url: 'https://site.test/' }] };
const json = (body, ok = true) => ({ ok, json: async () => body });

const mockFetch = ({ items = [], file = null }) => {
    const fn = vi.fn(async (url) =>
        String(url).includes('/api/get-music') ? json({ data: { tracks: { items } } }) : json(file)
    );
    vi.stubGlobal('fetch', fn);
    return fn;
};

describe('qobuz fallback', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('plays the exact ISRC match', async () => {
        const fn = mockFetch({
            items: [
                { id: 1, isrc: 'OTHER' },
                { id: 2, isrc: 'usqx91300108' },
            ],
            file: { success: true, data: { url: 'https://cdn.test/a.flac', sample: false } },
        });
        const stream = await getQobuzStream(settings, { id: '5', isrc: 'USQX91300108' }, 'LOSSLESS');
        expect(stream).toMatchObject({ url: 'https://cdn.test/a.flac', provider: 'qobuz', playbackType: 'direct' });
        expect(stream.listenId).toBeUndefined();
        expect(fn.mock.calls[1][0]).toBe('https://site.test/api/download-music?track_id=2&quality=6');
    });

    it('does not play a different recording when no ISRC matches', async () => {
        mockFetch({ items: [{ id: 1, isrc: 'OTHER' }], file: { success: true, data: { url: 'https://cdn.test/x' } } });
        expect(await getQobuzStream(settings, { isrc: 'USQX91300108' })).toBeNull();
    });

    it('rejects 30 second samples', async () => {
        mockFetch({ file: { success: true, data: { url: 'https://cdn.test/s', sample: true } } });
        expect(await getQobuzStream(settings, { id: 'qobuz-9' })).toBeNull();
    });

    it('plays qobuz- tracks by ID without a search', async () => {
        const fn = mockFetch({ file: { success: true, data: { url: 'https://cdn.test/b.flac' } } });
        expect((await getQobuzStream(settings, { id: 'qobuz-9' }))?.url).toBe('https://cdn.test/b.flac');
        expect(fn).toHaveBeenCalledTimes(1);
        expect(isQobuzId('qobuz-9')).toBe(true);
        expect(isQobuzId('155102871061270528')).toBe(false);
    });

    it('returns null when there is nothing to look up', async () => {
        const fn = mockFetch({});
        expect(await getQobuzStream(settings, { id: '5' })).toBeNull();
        expect(fn).not.toHaveBeenCalled();
    });
});
