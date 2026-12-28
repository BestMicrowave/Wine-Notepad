// Runs jobs that share a key one after another, so that an older write can't land last.
export function makeQueue() {
  const last = new Map();
  return {
    run(key, fn) {
      const job = (last.get(key) || Promise.resolve()).catch(() => {}).then(fn);
      last.set(key, job);
      const forget = () => { if (last.get(key) === job) last.delete(key); };
      job.then(forget, forget);
      return job;
    },
    settled: () => Promise.allSettled(last.values()),
  };
}
