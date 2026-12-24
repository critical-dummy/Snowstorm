import { useEffect, useRef } from 'react';
import { FramePayload } from '../hooks/useSnowBoard';
import { DisplayState } from '../soc/display';
import {
  DISPLAY_DEFAULT_HEIGHT,
  DISPLAY_DEFAULT_WIDTH,
  TOUCH_STATE,
} from '../soc/memoryMap';
import { TouchEventState } from '../soc/touch';

interface DisplayFramebufferProps {
  powered: boolean;
  displayState: DisplayState | null;
  frame: FramePayload | null;
  onTouchEvent?: (x: number, y: number, state: TouchEventState) => void;
}

export function DisplayFramebuffer({
  powered,
  displayState,
  frame,
  onTouchEvent,
}: DisplayFramebufferProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const pointerActiveRef = useRef(false);

  const width = displayState?.width ?? DISPLAY_DEFAULT_WIDTH;
  const height = displayState?.height ?? DISPLAY_DEFAULT_HEIGHT;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }

    if (
      !powered ||
      !frame ||
      !frame.state.enabled ||
      frame.pixels.byteLength < width * height * 4
    ) {
      ctx.fillStyle = '#000000';
      ctx.fillRect(0, 0, width, height);
      return;
    }

    const src = new Uint8ClampedArray(width * height * 4);
    src.set(frame.pixels.subarray(0, width * height * 4));
    const imageData = new ImageData(src, width, height);
    ctx.putImageData(imageData, 0, 0);
  }, [powered, width, height, frame]);

  const mapPointerToPanel = (ev: React.PointerEvent<HTMLCanvasElement>): { x: number; y: number } => {
    const rect = ev.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) {
      return { x: 0, y: 0 };
    }
    const nx = (ev.clientX - rect.left) / rect.width;
    const ny = (ev.clientY - rect.top) / rect.height;
    return {
      x: Math.max(0, Math.min(width - 1, Math.round(nx * (width - 1)))),
      y: Math.max(0, Math.min(height - 1, Math.round(ny * (height - 1)))),
    };
  };

  const handlePointerDown = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (!powered || !onTouchEvent) return;
    pointerActiveRef.current = true;
    try {
      ev.currentTarget.setPointerCapture(ev.pointerId);
    } catch {
      // Ignore synthetic events without active pointer id
    }
    const { x, y } = mapPointerToPanel(ev);
    onTouchEvent(x, y, TOUCH_STATE.DOWN);
  };

  const handlePointerMove = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (!powered || !onTouchEvent || !pointerActiveRef.current) return;
    const { x, y } = mapPointerToPanel(ev);
    onTouchEvent(x, y, TOUCH_STATE.MOVE);
  };

  const handlePointerEnd = (ev: React.PointerEvent<HTMLCanvasElement>) => {
    if (!pointerActiveRef.current) return;
    pointerActiveRef.current = false;
    try {
      ev.currentTarget.releasePointerCapture(ev.pointerId);
    } catch {
      // Ignore synthetic events without active pointer id
    }
    if (!powered || !onTouchEvent) return;
    const { x, y } = mapPointerToPanel(ev);
    onTouchEvent(x, y, TOUCH_STATE.UP);
  };

  return (
    <canvas
      ref={canvasRef}
      width={width}
      height={height}
      data-testid="framebuffer-canvas"
      aria-label="SnowBoard-M1 Display Framebuffer"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      className="h-full w-auto block bg-black touch-none cursor-crosshair"
      style={{
        aspectRatio: `${width} / ${height}`,
        imageRendering: 'pixelated',
      }}
    />
  );
}
