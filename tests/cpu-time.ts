/**
 * Milliseconds of CPU this thread has used. Speed budgets use it instead of the wall clock so that
 * a busy machine can't fail them. Only for synchronous work on the calling thread.
 */
export function cpuMs(): number {
  const { user, system } = process.threadCpuUsage();
  return (user + system) / 1000;
}
