/**
 * Main-thread browser sensor bridge for SnowBoard-M1 Sensor Hub (0x1000_A000).
 *
 * Subscribes to real DeviceMotionEvent, DeviceOrientationEvent, and (when
 * permitted) AmbientLightSensor, swallowing async permission/policy errors
 * cleanly so restricted iframes and desktop browsers never emit console errors.
 */

import { useEffect, useRef } from 'react';
import type { HostSensorSample } from '../soc/sensor';

interface AmbientLightSensorLike {
  illuminance?: number;
  start?: () => void;
  stop?: () => void;
  addEventListener?: (type: 'reading' | 'error', listener: () => void) => void;
  removeEventListener?: (type: 'reading' | 'error', listener: () => void) => void;
}

export function useSensorBridge(onSample: (sample: HostSensorSample) => void): void {
  const onSampleRef = useRef(onSample);
  onSampleRef.current = onSample;

  useEffect(() => {
    if (typeof window === 'undefined') return;

    let lastMotionAt = 0;
    let lastOrientAt = 0;

    const handleMotion = (ev: DeviceMotionEvent) => {
      const now = performance.now();
      if (now - lastMotionAt < 100) return;
      lastMotionAt = now;

      const acc = ev.accelerationIncludingGravity;
      const rot = ev.rotationRate;
      const hasAccel = acc && (acc.x !== null || acc.y !== null || acc.z !== null);
      const hasGyro = rot && (rot.alpha !== null || rot.beta !== null || rot.gamma !== null);
      if (!hasAccel && !hasGyro) return;

      onSampleRef.current({
        accelX: acc?.x ?? undefined,
        accelY: acc?.y ?? undefined,
        accelZ: acc?.z ?? undefined,
        gyroX: rot?.beta ?? undefined,
        gyroY: rot?.gamma ?? undefined,
        gyroZ: rot?.alpha ?? undefined,
        source: 'host',
      });
    };

    const handleOrientation = (ev: DeviceOrientationEvent) => {
      const now = performance.now();
      if (now - lastOrientAt < 100) return;
      lastOrientAt = now;
      if (ev.alpha === null && ev.beta === null && ev.gamma === null) return;

      onSampleRef.current({
        alpha: ev.alpha ?? undefined,
        beta: ev.beta ?? undefined,
        gamma: ev.gamma ?? undefined,
        source: 'host',
      });
    };

    try {
      window.addEventListener('devicemotion', handleMotion);
      window.addEventListener('deviceorientation', handleOrientation);
    } catch {
      // Blocked by browser/iframe permissions policy
    }

    let als: AmbientLightSensorLike | null = null;
    const handleAlsReading = () => {
      if (als && typeof als.illuminance === 'number' && Number.isFinite(als.illuminance)) {
        onSampleRef.current({ lux: als.illuminance, source: 'host' });
      }
    };
    const handleAlsError = () => {
      // Suppress NotAllowedError / NotReadableError on desktop or restricted iframes
      if (als) {
        try {
          als.removeEventListener?.('reading', handleAlsReading);
          als.removeEventListener?.('error', handleAlsError);
          als.stop?.();
        } catch {
          // Ignore teardown error
        }
        als = null;
      }
    };

    const AlsCtor = (window as unknown as { AmbientLightSensor?: new () => AmbientLightSensorLike })
      .AmbientLightSensor;
    if (typeof AlsCtor === 'function') {
      try {
        const candidate = new AlsCtor();
        candidate.addEventListener?.('reading', handleAlsReading);
        candidate.addEventListener?.('error', handleAlsError);
        als = candidate;
        candidate.start?.();
      } catch {
        als = null;
      }
    }

    return () => {
      try {
        window.removeEventListener('devicemotion', handleMotion);
        window.removeEventListener('deviceorientation', handleOrientation);
      } catch {
        // Ignore teardown error
      }
      if (als) {
        als.removeEventListener?.('reading', handleAlsReading);
        als.removeEventListener?.('error', handleAlsError);
        try {
          als.stop?.();
        } catch {
          // Ignore teardown error
        }
      }
    };
  }, []);
}
