import type { PaintLayer } from '../../parts/paint-design';
import { Store } from './store';
export const paintTool = new Store({
  target: 'hood', tool: 'select' as PaintLayer['kind'] | 'select' | 'move',
  color: '#ffffff', size: .06, hardness: .8, opacity: 1, mirror: false,
  text: 'COACHWORK', rotation: 0, scale: [.4, .2] as [
    number,
    number
  ],
  image: undefined as PaintLayer['image'], selectedLayer: null as string | null
});
