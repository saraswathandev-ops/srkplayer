import TrackPlayer, {
    AppKilledPlaybackBehavior,
    Capability,
    Event,
    RepeatMode,
    Track,
    useTrackPlayerEvents,
} from 'react-native-track-player';
import { NativeModules, AppState, Platform } from 'react-native';
import { type VideoItem } from '@/types/player';
import { getThumbnailUri } from '@/utils/thumbnailSource';

// ---------------------------------------------------------------------------
// Backwards-compatible exports used by player.tsx
// ---------------------------------------------------------------------------
export const isTrackPlayerAvailable = !!(
    NativeModules.TrackPlayerModule || NativeModules.RNTrackPlayer
);

export const useSafeTrackPlayerEvents = isTrackPlayerAvailable
    ? useTrackPlayerEvents
    : (_events: Event[], _handler: (event: unknown) => void) => {
        // no-op when the native TrackPlayer module is unavailable
    };


// ---------------------------------------------------------------------------
// PlaybackService – runs in background headless task
// ---------------------------------------------------------------------------
let remoteListenersRegistered = false;

export const PlaybackService = async function () {
    if (remoteListenersRegistered) return;
    const subscriptions: Array<{ remove: () => void }> = [];
    let interruptedTrackId: string | null = null;
    let remoteTail: Promise<void> = Promise.resolve();
    // Serialize media commands from notifications, Bluetooth and audio focus.
    const dispatch = (action: () => Promise<void>) => {
        remoteTail = remoteTail.then(action).catch(error => {
            console.warn("Background playback command failed", error);
        });
    };
    const clearResume = () => { interruptedTrackId = null; };
    try {
        subscriptions.push(TrackPlayer.addEventListener(Event.RemotePlay, () => dispatch(async () => {
            clearResume();
            await TrackPlayer.play();
        })));
        subscriptions.push(TrackPlayer.addEventListener(Event.RemotePause, () => dispatch(async () => {
            clearResume();
            await TrackPlayer.pause();
        })));
        subscriptions.push(TrackPlayer.addEventListener(Event.RemoteStop, () => dispatch(async () => {
            clearResume();
            await TrackPlayer.stop();
            await TrackPlayer.reset();
        })));
        subscriptions.push(TrackPlayer.addEventListener(Event.RemoteNext, () => dispatch(async () => {
            clearResume();
            const index = await TrackPlayer.getActiveTrackIndex();
            const queue = await TrackPlayer.getQueue();
            if (index != null && index + 1 < queue.length) await TrackPlayer.skipToNext();
        })));
        subscriptions.push(TrackPlayer.addEventListener(Event.RemotePrevious, () => dispatch(async () => {
            clearResume();
            const index = await TrackPlayer.getActiveTrackIndex();
            if (index != null && index > 0) await TrackPlayer.skipToPrevious();
        })));
        subscriptions.push(TrackPlayer.addEventListener(Event.RemoteSeek, event => dispatch(async () => {
            if (!Number.isFinite(event.position)) return;
            const { duration } = await TrackPlayer.getProgress();
            const position = Math.max(0, event.position);
            await TrackPlayer.seekTo(duration > 0 ? Math.min(position, duration) : position);
        })));
        subscriptions.push(TrackPlayer.addEventListener(Event.RemoteDuck, event => dispatch(async () => {
            if (event.paused || event.permanent) {
                if (event.permanent) clearResume();
                else if (interruptedTrackId === null && await TrackPlayer.getPlayWhenReady()) {
                    const track = await TrackPlayer.getActiveTrack();
                    interruptedTrackId = track?.id != null ? String(track.id) : null;
                }
                await TrackPlayer.pause();
                return;
            }
            const resumeId = interruptedTrackId;
            clearResume();
            if (!resumeId) return;
            const track = await TrackPlayer.getActiveTrack();
            if (track?.id != null && String(track.id) === resumeId) await TrackPlayer.play();
        })));
        remoteListenersRegistered = true;
    } catch (error) {
        for (const subscription of subscriptions) subscription.remove();
        console.error("TrackPlayer PlaybackService setup failed", error);
    }
};

// ---------------------------------------------------------------------------
// Player setup
// ---------------------------------------------------------------------------
export let isSetup = false;

/** Reset the setup flag so the next setupTrackPlayer() call re-initialises RNTP. */
export function resetSetupFlag(): void {
    isSetup = false;
}

// ---------------------------------------------------------------------------
// Audio-play-in-flight guard
//
// Set by TrackPlayerContext.playAudio() while it owns TrackPlayer.reset() so
// that the video-unmount background handoff can detect the race and bail out
// instead of conflicting with the concurrent audio session start.
// ---------------------------------------------------------------------------
let _audioPlayInFlight = false;

export function setAudioPlayInFlight(value: boolean): void {
    _audioPlayInFlight = value;
}

export function isAudioPlayInFlight(): boolean {
    return _audioPlayInFlight;
}

export async function setupTrackPlayer(): Promise<void> {
    if (isSetup) return;

    // On Android, TrackPlayer setup must happen in foreground
    if (Platform.OS === 'android' && AppState.currentState !== 'active') {
        return;
    }

    try {
        try {
            await TrackPlayer.setupPlayer({
                maxCacheSize: 1024 * 5, // 5 MB cache
            });
        } catch (e) {
            // A second setup call may fail because the native player already exists.
            // Verify it actually responds before marking it ready.
            await TrackPlayer.getPlaybackState();
        }

        try {
            await TrackPlayer.updateOptions({
                // Notification primary buttons
                capabilities: [
                    Capability.Play,
                    Capability.Pause,
                    Capability.Stop,
                    Capability.SeekTo,
                    Capability.SkipToNext,
                    Capability.SkipToPrevious,
                ],
                // Android compact notification view (Max 3 usually)
                compactCapabilities: [
                    Capability.Play,
                    Capability.Pause,
                    Capability.SkipToNext,
                ],
                android: {
                    appKilledPlaybackBehavior: AppKilledPlaybackBehavior.ContinuePlayback,
                },
                progressUpdateEventInterval: 1,
            });
        } catch (e) {
            console.warn("TrackPlayer.updateOptions failed", e);
            throw e;
        }

        try {
            await TrackPlayer.setRepeatMode(RepeatMode.Off);
        } catch (e) {
            console.log("TrackPlayer.setRepeatMode failed", e);
        }

        isSetup = true;
    } catch (err) {
        console.error("Critical TrackPlayer setup error", err);
        // Do NOT set isSetup = true here — setup failed, so next call should retry.
    }
}

export function isTrackPlayerReady(): boolean {
    return isSetup;
}

// ---------------------------------------------------------------------------
// Helper: convert a VideoItem to an RNTP Track object
// ---------------------------------------------------------------------------
export function videoItemToTrack(video: VideoItem): Track {
    const rawArtwork = getThumbnailUri(video.thumbnail) ?? undefined;
    // Android notification requires file:// scheme for local paths
    const artwork = rawArtwork && !rawArtwork.startsWith('http') && !rawArtwork.startsWith('file://')
        ? `file://${rawArtwork}`
        : rawArtwork;

    return {
        // Keep original VideoItem metadata on the track object while preserving
        // the normalized RNTP fields below.
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        ...(video as any),
        id: video.id,
        url: video.uri,
        title: video.title,
        artist: video.artist ?? video.folder ?? 'Unknown',
        album: video.album ?? video.folder ?? 'Unknown Album',
        artwork,
        duration: video.duration > 0 ? video.duration / 1000 : undefined, // convert ms → s
    };
}
