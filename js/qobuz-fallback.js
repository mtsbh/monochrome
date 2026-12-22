// Fork-only: plays and downloads through the site's own Qobuz endpoints
// (netlify/functions/qobuz-stream.js, server.mjs) when the main backend can't serve a track.
// Kept apart from api.js / music-api.js so upstream merges stay small.

const TIMEOUT_MS = 8000;
const FORMAT_IDS = { HI_RES_LOSSLESS: '27', LOSSLESS: '6', HIGH: '5', LOW: '5' };

export const isQobuzId = (id) => typeof id === 'string' && id.startsWith('qobuz-');

async function fetchJson(url) {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    return res.ok ? res.json() : null;
}

async function instanceUrls(settings) {
    const instances = await Promise.resolve(settings?.getInstances?.('qobuz')).catch(() => []);
    return (instances || [])
        .map((i) => (typeof i === 'string' ? i : i?.url))
        .filter((url) => typeof url === 'string' && url)
        .map((url) => url.replace(/\/+$/, ''));
}

async function fileUrl(baseUrl, trackId, quality) {
    const format = FORMAT_IDS[quality] || '6';
    const json = await fetchJson(
        `${baseUrl}/api/download-music?track_id=${encodeURIComponent(trackId)}&quality=${format}`
    );
    // sample:true is a 30s preview, which is worse than reporting the track as unavailable.
    return json?.success && json.data?.url && !json.data.sample ? json.data.url : null;
}

function toStream(url, quality, audioInfo = null) {
    const lossless = quality !== 'HIGH' && quality !== 'LOW';
    return {
        url,
        sourceUrl: url,
        provider: 'qobuz',
        source: 'Qobuz',
        playbackType: 'direct',
        quality: lossless ? 'LOSSLESS' : 'HIGH',
        qualityRequested: quality,
        mimeType: lossless ? 'audio/flac' : 'audio/mpeg',
        waveform: null,
        rgInfo: {
            trackReplayGain: audioInfo?.replaygain_track_gain ?? 0,
            trackPeakAmplitude: audioInfo?.replaygain_track_peak ?? 1,
            albumReplayGain: audioInfo?.replaygain_album_gain ?? 0,
            albumPeakAmplitude: audioInfo?.replaygain_album_peak ?? 1,
        },
    };
}

/**
 * @param {{getInstances?: Function}} settings
 * @param {{id?: string, isrc?: string}} track `qobuz-<id>` tracks play by ID, the rest by exact ISRC match
 * @param {string} quality
 * @returns {Promise<object|null>} stream info, or null when Qobuz can't serve it
 */
export async function getQobuzStream(settings, track, quality = 'LOSSLESS') {
    const directId = isQobuzId(track?.id) ? track.id.slice('qobuz-'.length) : null;
    const isrc = String(track?.isrc || '').toLowerCase();
    if (!directId && !isrc) return null;

    for (const baseUrl of await instanceUrls(settings)) {
        try {
            if (directId) {
                const url = await fileUrl(baseUrl, directId, quality);
                if (url) return toStream(url, quality);
                continue;
            }
            const found = await fetchJson(`${baseUrl}/api/get-music?q=${encodeURIComponent(isrc)}&offset=0`);
            const match = found?.data?.tracks?.items?.find((t) => t.isrc?.toLowerCase() === isrc);
            const url = match?.id ? await fileUrl(baseUrl, match.id, quality) : null;
            if (url) return toStream(url, quality, match.audio_info);
        } catch (err) {
            console.warn(`Qobuz fallback failed on ${baseUrl}:`, err);
        }
    }
    return null;
}
