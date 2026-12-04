import { EventEmitter } from 'node:events';

/** In-process event bus feeding authenticated SSE streams. Events are always tenant-tagged. */
export interface AppEvent {
  orgId: string;
  userId?: string;            // restrict to a single user
  type: 'notification' | 'job' | 'record' | 'ai';
  data: Record<string, unknown>;
}

const bus = new EventEmitter();
bus.setMaxListeners(1000);

export const publish = (e: AppEvent) => bus.emit('event', e);
export const subscribe = (fn: (e: AppEvent) => void) => {
  bus.on('event', fn);
  return () => bus.off('event', fn);
};
