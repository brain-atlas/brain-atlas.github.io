import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';

import { createLessonCatalog } from '../../src/lesson/catalog.js';

export const REPO_ROOT = new URL('../../', import.meta.url);

const BASE_CATALOG_FILES = Object.freeze([
  'public/data/entities.json',
  'public/data/fidelity.json',
  'public/data/fibre_filter_presets.json',
]);

const PRODUCTION_CATALOG_FILES = Object.freeze([
  ...BASE_CATALOG_FILES,
  'public/data/julich_regions.json',
]);

let baseCatalogPromise;
let productionCatalogPromise;

export function readRepoJson(relativePath) {
  return JSON.parse(readFileSync(new URL(relativePath, REPO_ROOT), 'utf8'));
}

async function readRepoJsonAsync(relativePath) {
  return JSON.parse(await readFile(new URL(relativePath, REPO_ROOT), 'utf8'));
}

export function loadBaseCatalog() {
  if (!baseCatalogPromise) {
    baseCatalogPromise = Promise.all(
      BASE_CATALOG_FILES.map((relativePath) => readRepoJsonAsync(relativePath)),
    ).then(([entities, fidelity, presets]) =>
      createLessonCatalog(entities, fidelity, presets),
    );
  }
  return baseCatalogPromise;
}

export function loadProductionCatalog() {
  if (!productionCatalogPromise) {
    productionCatalogPromise = Promise.all(
      PRODUCTION_CATALOG_FILES.map((relativePath) => readRepoJsonAsync(relativePath)),
    ).then(([entities, fidelity, presets, julichRegions]) =>
      createLessonCatalog(entities, fidelity, presets, julichRegions),
    );
  }
  return productionCatalogPromise;
}
