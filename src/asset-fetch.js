const jsonCache = new Map();

export function assetUrl(relativePath) {
  const base = import.meta.env?.BASE_URL || './';
  const prefix = base.endsWith('/') ? base : `${base}/`;
  return `${prefix}${String(relativePath).replace(/^(?:\.\/|\/)+/, '')}`;
}

export function fetchCachedJson(relativePath) {
  const url = assetUrl(relativePath);
  if (!jsonCache.has(url)) {
    const request = fetch(url).then((response) => {
      if (!response.ok) throw new Error(`failed to load ${relativePath}: ${response.status}`);
      return response.json();
    }).catch((error) => {
      jsonCache.delete(url);
      throw error;
    });
    jsonCache.set(url, request);
  }
  return jsonCache.get(url);
}
