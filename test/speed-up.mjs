// Loaded before receiver.mjs in the tests: short timers, and a stand-in for IndiaMART's Pull API.
const realInterval = globalThis.setInterval;
globalThis.setInterval = (fn, ms) => realInterval(fn, ms === 15_000 ? 100 : ms === 900_000 ? 150 : ms);
const realFetch = globalThis.fetch;
globalThis.fetch = (url, o) => (String(url).startsWith('https://mapi.indiamart.com/')
  ? realFetch(process.env.FAKE_PULL + '?' + String(url).split('?')[1], o) : realFetch(url, o));
