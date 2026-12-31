import {
  GlassLens as Lens,
  type GlassLensProps,
} from '@/components/liquid-glass/glass-lens';
import { useGlassReady } from './useGlassReady';

export * from '@/components/liquid-glass/glass-lens';

export function GlassLens(props: GlassLensProps) {
  const ready = useGlassReady();
  return <Lens {...props} disabled={props.disabled || !ready} />;
}
export default GlassLens;
