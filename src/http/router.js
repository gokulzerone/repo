// A very small router: exact paths and `/:param` segments, nothing more.

export function createRouter() {
  const routes = [];

  const add = (method, pattern, handler) => {
    const segments = pattern.split('/').filter(Boolean);
    routes.push({ method, segments, handler, pattern });
  };

  return {
    get: (pattern, handler) => add('GET', pattern, handler),
    post: (pattern, handler) => add('POST', pattern, handler),
    match(method, pathname) {
      const parts = pathname.split('/').filter(Boolean);
      for (const route of routes) {
        if (route.method !== method || route.segments.length !== parts.length) continue;
        const params = {};
        let ok = true;
        for (let i = 0; i < route.segments.length; i += 1) {
          const seg = route.segments[i];
          if (seg.startsWith(':')) params[seg.slice(1)] = decodeURIComponent(parts[i]);
          else if (seg !== parts[i]) { ok = false; break; }
        }
        if (ok) return { handler: route.handler, params };
      }
      return null;
    },
  };
}
