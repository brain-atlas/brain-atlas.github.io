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

export default Object.freeze({
  'https-url': Object.freeze({ type: 'string', validate: isCredentialFreeHttps }),
  'lesson-asset-path': Object.freeze({ type: 'string', validate: isSafeLessonAssetPath }),
});
