const LESSON_ASSET_PATH_RE = /^lessons\/[a-z0-9-]+(?:\/[a-z0-9-]+)+\.(?:svg|png|webp|jpe?g)$/;

export function isCredentialFreeHttps(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && Boolean(url.hostname) &&
      url.username === '' && url.password === '';
  } catch {
    return false;
  }
}

export function isSafeLessonAssetPath(value) {
  return typeof value === 'string' && !value.includes('..') && LESSON_ASSET_PATH_RE.test(value);
}

export function isAllowedMarkdownUrl(value, { image = false, definition = false } = {}) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim();
  if (definition) {
    if (normalized.startsWith('#')) return normalized;
    if (normalized.startsWith('asset:')) {
      return isSafeLessonAssetPath(normalized.slice('asset:'.length)) ? normalized : null;
    }
    return isCredentialFreeHttps(normalized) ? normalized : null;
  }
  if (!image && normalized.startsWith('#')) return normalized;
  if (image && normalized.startsWith('asset:')) {
    return isSafeLessonAssetPath(normalized.slice('asset:'.length)) ? normalized : null;
  }
  return isCredentialFreeHttps(normalized) ? normalized : null;
}

export default Object.freeze({
  'https-url': Object.freeze({ type: 'string', validate: isCredentialFreeHttps }),
  'lesson-asset-path': Object.freeze({ type: 'string', validate: isSafeLessonAssetPath }),
});
