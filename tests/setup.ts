import { afterEach } from 'vitest';

// Vitest's worker fails a run ("Timeout calling onTaskUpdate") when it can't read a reply for 60 s.
// Synchronous tests chain without ever reaching the event loop, so let it poll between them.
const realSetTimeout = setTimeout; // some tests install fake timers
afterEach(() => new Promise<void>((resolve) => realSetTimeout(resolve, 1)));
