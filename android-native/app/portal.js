import { reconciler } from './renderer';

export function createPortal(children, container, key = null) {
  return reconciler.createPortal(children, container, null, key);
}
