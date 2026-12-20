// Runs the geocoder worker (geocode-thread.mjs) and gives the HTTP side a promise per lookup.
// Answers are cached for a minute; too many waiting lookups are refused instead of piling up.
import {Worker} from 'node:worker_threads';
export function createGeocodePool(root, {timeoutMs = 10000, maxPending = 200} = {}) {
  let worker, ready, serial = 0, closed = false;
  const pending = new Map(), cache = new Map();
  const fail = (message, status = 503) => Object.assign(new Error(message), {status});
  function reject(error) { for (const job of pending.values()) { clearTimeout(job.timer); job.reject(error) } pending.clear() }
  function start() {
    const current = new Worker(new URL('./geocode-thread.mjs', import.meta.url), {workerData: {root}});
    worker = current;
    ready = new Promise((resolve, rej) => { current.once('error', rej); current.on('message', m => { if (m.ready) resolve(m) }) });
    ready.catch(() => {});
    current.on('message', ({id, result, error}) => {
      const job = pending.get(id); if (!job) return;
      pending.delete(id); clearTimeout(job.timer);
      if (error) job.reject(fail(error, 400)); else job.resolve(result);
    });
    const down = () => { if (worker !== current) return; worker = null; reject(fail('Сервис адресов перезапускается')) };
    current.on('error', down); current.on('exit', down);
    current.unref();
  }
  async function call(op, args) {
    if (closed) throw fail('Сервис остановлен');
    const key = op + JSON.stringify(args), hit = cache.get(key);
    if (hit && hit.until > Date.now()) return hit.value;
    if (pending.size >= maxPending) throw fail('Сервис занят. Повторите запрос позже');
    if (!worker) start();
    await ready;
    if (!worker) throw fail('Сервис адресов перезапускается');
    const id = ++serial, value = await new Promise((resolve, rej) => {
      const timer = setTimeout(() => { pending.delete(id); rej(fail('Время поиска истекло')) }, timeoutMs);
      pending.set(id, {resolve, reject: rej, timer});
      worker.postMessage({id, op, args});
    });
    cache.set(key, {value, until: Date.now() + 60000});
    while (cache.size > 500) cache.delete(cache.keys().next().value);
    return value;
  }
  return {forward: args => call('forward', args), reverse: args => call('reverse', args), warm: () => { if (!worker) start(); return ready },
    close() { closed = true; reject(fail('Сервис остановлен')); worker?.terminate(); worker = null }};
}
