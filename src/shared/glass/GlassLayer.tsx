import {
  GlassLayer as Layer,
  type GlassLayerProps,
} from '@/components/liquid-glass/glass-layer';
import { useGlassReady } from './useGlassReady';

export * from '@/components/liquid-glass/glass-layer';

/** Preserve the actual host, its CSS fallback, focus, and all event handlers. */
export function GlassLayer(props: GlassLayerProps) {
  const ready = useGlassReady();
  return <Layer {...props} disabled={props.disabled || !ready} />;
}
export default GlassLayer;
