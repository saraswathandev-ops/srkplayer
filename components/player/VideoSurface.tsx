import React, { forwardRef, useImperativeHandle, useRef } from "react";
import {
  findNodeHandle,
  Platform,
  requireNativeComponent,
  UIManager,
  type NativeSyntheticEvent,
  type ViewProps,
} from "react-native";
import Video, { type ReactVideoProps } from "react-native-video";

import { createPlaybackCommands, createVlcCommands, type PlaybackCommands, type PlaybackEngine } from "@/features/playback/engines/playbackCommands";

export type VideoSurfaceRef = PlaybackCommands & { enterPictureInPicture?: () => Promise<void> };

type AudioTracks = Parameters<NonNullable<ReactVideoProps["onAudioTracks"]>>[0]["audioTracks"];
export type VideoChapter = { index: number; title?: string | null; startMs: number };
export type SubtitleTrack = { index: number; title?: string; language?: string; selected?: boolean };
type Metadata = {
  durationMs: number;
  width: number;
  height: number;
  audioTracks: AudioTracks;
  subtitleTracks: SubtitleTrack[];
  chapters?: VideoChapter[];
};
type VlcEvent =
  | ({ type: "load" | "metadata" | "tracks" } & Metadata)
  | { type: "loadStart" | "end" | "error" | "subtitleError" | "subtitleDelayError" | "audioDelayError" | "pipRejected" }
  | { type: "buffer"; buffering: boolean }
  | { type: "pipStatus"; active: boolean }
  | { type: "progress"; positionMs: number; durationMs: number };

type NativeProps = ViewProps & {
  uri: string;
  paused?: boolean;
  backgroundPlay?: boolean;
  repeat?: boolean;
  rate?: number;
  volume?: number;
  muted?: boolean;
  audioTrack?: number;
  subtitleTrack?: number;
  subtitleFile?: string;
  subtitleDelayMs?: number;
  audioDelayMs?: number;
  resizeMode?: string;
  softwareDecoding?: boolean;
  onVlcEvent: (event: NativeSyntheticEvent<VlcEvent>) => void;
};

const manager = "SrkVlcVideo";
const hasVlc = Platform.OS === "android" && UIManager.hasViewManagerConfig(manager);
const NativeVlc = hasVlc ? requireNativeComponent<NativeProps>(manager) : null;

export const isVlcVideoAvailable = NativeVlc !== null;

type VideoSurfaceProps = ReactVideoProps & {
  engine: PlaybackEngine;
  sessionId?: string;
  softwareDecoding?: boolean;
  subtitleTrack?: number;
  subtitleFile?: string;
  subtitleDelayMs?: number;
  onSubtitleDelayError?: () => void;
  audioDelayMs?: number;
  onAudioDelayError?: () => void;
  onSubtitleError?: () => void;
  onSubtitleTracks?: (tracks: SubtitleTrack[]) => void;
  onChapters?: (chapters: VideoChapter[]) => void;
  onPictureInPictureRejected?: () => void;
};

const VideoSurface = forwardRef<VideoSurfaceRef, VideoSurfaceProps>(function VideoSurface(
  { engine, sessionId, softwareDecoding, subtitleTrack, subtitleFile, subtitleDelayMs, audioDelayMs, onAudioDelayError, onSubtitleDelayError, onSubtitleTracks, onSubtitleError, onChapters, onPictureInPictureRejected, ...props },
  ref
) {
  const vlcRef = useRef<React.ElementRef<NonNullable<typeof NativeVlc>>>(null);
  const media3Ref = useRef<React.ElementRef<typeof Video>>(null);
  const sourceUri = typeof props.source === "object" ? props.source?.uri : undefined;
  const uri = typeof sourceUri === "string" ? sourceUri : undefined;
  const useVlc = engine === "libvlc" && NativeVlc !== null;

  useImperativeHandle(ref, () => useVlc
    ? {
        ...createVlcCommands(milliseconds => {
          const tag = findNodeHandle(vlcRef.current);
          if (tag !== null) UIManager.dispatchViewManagerCommand(tag, "seek", [milliseconds]);
        }),
        enterPictureInPicture: async () => {
          const tag = findNodeHandle(vlcRef.current);
          if (tag === null) throw new Error("Video surface unavailable");
          UIManager.dispatchViewManagerCommand(tag, "enterPictureInPicture", []);
        },
      }
    : {
        ...createPlaybackCommands(seconds => { media3Ref.current?.seek(seconds); }),
        enterPictureInPicture: async () => {
          const surface = media3Ref.current;
          if (!surface) throw new Error("Video surface unavailable");
          await surface.enterPictureInPicture();
        },
      },
  [useVlc]);

  if (!useVlc || !NativeVlc) return <Video {...props} ref={media3Ref} />;
  if (!uri) return null;

  const onVlcEvent = ({ nativeEvent: event }: NativeSyntheticEvent<VlcEvent>) => {
    switch (event.type) {
      case "loadStart":
        props.onLoadStart?.({ uri, type: "", isNetwork: /^https?:\/\//i.test(uri) });
        break;
      case "load":
        onSubtitleTracks?.(event.subtitleTracks);
        onChapters?.(event.chapters ?? []);
        props.onLoad?.({
          currentTime: 0,
          duration: event.durationMs / 1000,
          naturalSize: {
            width: event.width,
            height: event.height,
            orientation: event.width >= event.height ? "landscape" : "portrait",
          },
          audioTracks: event.audioTracks,
          textTracks: [],
          videoTracks: [],
        });
        props.onReadyForDisplay?.();
        break;
      case "metadata":
      case "tracks":
        onSubtitleTracks?.(event.subtitleTracks);
        onChapters?.(event.chapters ?? []);
        props.onAudioTracks?.({ audioTracks: event.audioTracks });
        break;
      case "buffer":
        props.onBuffer?.({ isBuffering: event.buffering });
        break;
      case "pipStatus":
        props.onPictureInPictureStatusChanged?.({ isActive: event.active });
        break;
      case "pipRejected":
        onPictureInPictureRejected?.();
        break;
      case "progress":
        props.onProgress?.({
          currentTime: event.positionMs / 1000,
          seekableDuration: event.durationMs / 1000,
          playableDuration: event.durationMs / 1000,
        });
        break;
      case "end":
        props.onEnd?.();
        break;
      case "audioDelayError":
        onAudioDelayError?.();
        break;
      case "subtitleDelayError":
        onSubtitleDelayError?.();
        break;
      case "subtitleError":
        onSubtitleError?.();
        break;
      case "error":
        props.onBuffer?.({ isBuffering: false });
        props.onError?.({ error: { errorCode: "LIBVLC_PLAYBACK", errorString: "libVLC could not open or play this video." } });
        break;
    }
  };

  const selectedTrack = props.selectedAudioTrack?.value;
  return (
    <NativeVlc
      key={JSON.stringify([sessionId, uri, softwareDecoding])}
      ref={vlcRef}
      style={props.style}
      uri={uri}
      paused={props.paused}
      backgroundPlay={props.playInBackground}
      repeat={props.repeat}
      rate={props.rate}
      volume={props.volume}
      muted={props.muted}
      audioTrack={typeof selectedTrack === "number" ? selectedTrack : undefined}
      subtitleTrack={subtitleTrack}
      subtitleFile={subtitleFile}
      subtitleDelayMs={subtitleDelayMs}
      audioDelayMs={audioDelayMs}
      resizeMode={props.resizeMode}
      softwareDecoding={softwareDecoding}
      onVlcEvent={onVlcEvent}
    />
  );
});

export default VideoSurface;
