/**
 * Main-thread Web Audio API output bridge for SnowBoard-M1 Audio Codec (0x1000_9000).
 *
 * Lazily creates AudioContext strictly inside user-gesture unlock (never on mount),
 * removes statechange listeners cleanly on unmount, uses scheduled
 * AudioBufferSourceNode chunks, and reports real AudioContext.state honestly.
 */

import { useCallback, useEffect, useRef } from 'react';
import { AUDIO_HOST_STATE } from '../soc/memoryMap';

export function useAudioOutput(onHostStateChange: (stateCode: number) => void) {
  const ctxRef = useRef<AudioContext | null>(null);
  const stateListenerRef = useRef<(() => void) | null>(null);
  const nextTimeRef = useRef<number>(0);
  const onStateRef = useRef(onHostStateChange);
  onStateRef.current = onHostStateChange;

  const mapState = useCallback((ctx: AudioContext | null): number => {
    if (!ctx) return AUDIO_HOST_STATE.UNAVAILABLE;
    switch (ctx.state) {
      case 'running':
        return AUDIO_HOST_STATE.RUNNING;
      case 'suspended':
        return AUDIO_HOST_STATE.SUSPENDED;
      case 'closed':
        return AUDIO_HOST_STATE.CLOSED;
      default:
        return AUDIO_HOST_STATE.UNAVAILABLE;
    }
  }, []);

  const ensureContext = useCallback((): AudioContext | null => {
    if (typeof window === 'undefined') {
      onStateRef.current(AUDIO_HOST_STATE.UNAVAILABLE);
      return null;
    }
    if (ctxRef.current) return ctxRef.current;

    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtor) {
      onStateRef.current(AUDIO_HOST_STATE.UNAVAILABLE);
      return null;
    }

    try {
      const ctx = new AudioCtor();
      ctxRef.current = ctx;
      nextTimeRef.current = ctx.currentTime;
      const emit = () => {
        if (ctxRef.current === ctx) {
          onStateRef.current(mapState(ctx));
        }
      };
      stateListenerRef.current = emit;
      ctx.addEventListener('statechange', emit);
      emit();
      return ctx;
    } catch {
      onStateRef.current(AUDIO_HOST_STATE.UNAVAILABLE);
      return null;
    }
  }, [mapState]);

  const reportInitialState = useCallback((): void => {
    if (typeof window === 'undefined') {
      onStateRef.current(AUDIO_HOST_STATE.UNAVAILABLE);
      return;
    }
    if (ctxRef.current) {
      onStateRef.current(mapState(ctxRef.current));
      return;
    }
    const AudioCtor =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    // Report SUSPENDED before first user gesture without triggering autoplay warnings/errors.
    onStateRef.current(AudioCtor ? AUDIO_HOST_STATE.SUSPENDED : AUDIO_HOST_STATE.UNAVAILABLE);
  }, [mapState]);

  const unlockAudio = useCallback((): void => {
    const ctx = ensureContext();
    if (!ctx) return;
    if (ctx.state === 'suspended') {
      void ctx
        .resume()
        .then(() => {
          if (ctxRef.current === ctx) {
            onStateRef.current(mapState(ctx));
          }
        })
        .catch(() => {
          if (ctxRef.current === ctx) {
            onStateRef.current(mapState(ctx));
          }
        });
    } else {
      onStateRef.current(mapState(ctx));
    }
  }, [ensureContext, mapState]);

  const enqueuePcm = useCallback(
    (sampleRate: number, channels: 1 | 2, samples: Float32Array): void => {
      if (samples.length === 0) return;
      const ctx = ctxRef.current;
      if (!ctx || ctx.state !== 'running') {
        onStateRef.current(
          ctx ? mapState(ctx) : AUDIO_HOST_STATE.SUSPENDED,
        );
        return;
      }

      const frameCount = Math.floor(samples.length / channels);
      if (frameCount <= 0) return;

      try {
        const buffer = ctx.createBuffer(channels, frameCount, sampleRate);
        if (channels === 1) {
          buffer.getChannelData(0).set(samples.subarray(0, frameCount));
        } else {
          const left = buffer.getChannelData(0);
          const right = buffer.getChannelData(1);
          for (let i = 0; i < frameCount; i += 1) {
            left[i] = samples[i * 2];
            right[i] = samples[i * 2 + 1];
          }
        }

        const src = ctx.createBufferSource();
        src.buffer = buffer;
        src.connect(ctx.destination);

        const now = ctx.currentTime;
        const startAt = Math.max(now + 0.005, nextTimeRef.current);
        src.start(startAt);
        nextTimeRef.current = startAt + buffer.duration;
      } catch {
        // Ignore transient scheduling errors on closed context
      }
    },
    [mapState],
  );

  useEffect(() => {
    return () => {
      const ctx = ctxRef.current;
      const listener = stateListenerRef.current;
      ctxRef.current = null;
      stateListenerRef.current = null;
      if (ctx) {
        if (listener) {
          ctx.removeEventListener('statechange', listener);
        }
        void ctx.close().catch(() => undefined);
      }
    };
  }, []);

  return { ensureContext, reportInitialState, unlockAudio, enqueuePcm };
}
