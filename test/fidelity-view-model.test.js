import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';

import { createLessonCatalog } from '../src/lesson/index.js';
import { createFidelityViewModel } from '../src/ui/fidelity-view-model.js';

const json = async (path) => JSON.parse(await readFile(new URL(`../${path}`, import.meta.url), 'utf8'));
const catalogPromise = Promise.all([
  json('public/data/entities.json'),
  json('public/data/fidelity.json'),
]).then(([entities, fidelity]) => createLessonCatalog(entities, fidelity));

test('scene fidelity keeps geometry and activity statuses separate', async () => {
  const catalog = await catalogPromise;
  const model = createFidelityViewModel({
    fidelityIds: ['fidelity.anterior-pathway', 'fidelity.julich-regions'],
    entityIds: ['pathway.anterior', 'region.lgn'],
  }, catalog);

  assert.deepEqual(model.geometryStatuses, ['Data-derived', 'Derived', 'Schematic']);
  assert.deepEqual(model.activityStatuses, ['Modeled', 'Illustrative']);
  assert.deepEqual(model.records.map(({ id }) => id), [
    'fidelity.anterior-pathway',
    'fidelity.julich-regions',
  ]);
  assert.deepEqual(model.records[0].subjects, ['Anterior eye to LGN pathway']);
  assert.deepEqual(model.records[1].subjects, ['LGN']);
  assert.equal(Object.isFrozen(model), true);
});

test('a geometry-only scene states Activity: None explicitly', async () => {
  const catalog = await catalogPromise;
  const model = createFidelityViewModel({
    fidelityIds: ['fidelity.julich-regions'],
    entityIds: ['region.lgn', 'region.v1'],
  }, catalog);

  assert.deepEqual(model.activityStatuses, ['None']);
  assert.deepEqual(model.records[0].subjects, ['LGN', 'V1']);
});

test('detailed records expose assumptions, uncertainty, material limits, sources, and licenses', async () => {
  const catalog = await catalogPromise;
  const model = createFidelityViewModel({
    fidelityIds: ['fidelity.optic-radiation'],
    entityIds: ['pathway.optic-radiation'],
  }, catalog);
  const record = model.records[0];

  assert.ok(record.assumptions.length > 0);
  assert.ok(record.uncertainties.length > 0);
  assert.ok(record.limitations.length > 0);
  assert.equal(record.limitations.every(({ material }) => material === true), true);
  assert.ok(record.sources.every(({ url }) => url.startsWith('https://')));
  assert.ok(record.licenses.every(({ url }) => url.startsWith('https://')));
  assert.doesNotThrow(() => structuredClone(model));
});

test('cortex disclosure identifies retained source and meshing parameters', async () => {
  const model = createFidelityViewModel({ fidelityIds: ['fidelity.cortex'] }, await catalogPromise);
  const uncertainty = model.records[0].uncertainties.join(' ');
  assert.match(uncertainty, /tools\/assets\/manifest\.json/);
  assert.match(uncertainty, /tools\/assets\/cortex\.py/);
  assert.doesNotMatch(uncertainty, /not checked in/);
});

for (const [id, replayClass] of [['optic-radiation', 4], ['superficial-white-matter', 3]]) {
  test(`${id} disclosure distinguishes failed tracking replay from reproducible post-processing`, async () => {
    const model = createFidelityViewModel({ fidelityIds: [`fidelity.${id}`] }, await catalogPromise);
    const uncertainty = model.records[0].uncertainties.join(' ');
    assert.match(uncertainty, /manual.*replay.*did not reproduce/i);
    assert.match(uncertainty, new RegExp(`class ${replayClass}`));
    assert.match(uncertainty, /byte-reproducible only from the recovered.*intermediate/i);
    assert.match(uncertainty, /no retained FIB build record/);
    assert.doesNotMatch(uncertainty, /have not been replayed/);
  });
}

test('chronometric-cascade disclosure reflects traveling-dot wavefronts, centroid orientation, and temporary SWM boost', async () => {
  const model = createFidelityViewModel({ fidelityIds: ['fidelity.chronometric-cascade'] }, await catalogPromise);
  const record = model.records[0];
  const limitations = record.limitations.map(({ summary }) => summary).join(' ');
  assert.doesNotMatch(record.geometry.summary, /without adding geometry/i);
  assert.doesNotMatch(record.geometry.summary, /cascadeBridgePoints|cascadeWavePoints/);
  assert.match(record.geometry.summary, /traveling bridge packets/i);
  assert.match(record.geometry.summary, /cortical surface wave dots/i);
  assert.match(record.activity.summary, /traveling-dot packets/i);
  assert.match(record.activity.summary, /stage centroids/i);
  assert.match(record.activity.summary, /never.*raw streamline array order/i);
  assert.match(record.activity.summary, /skipped when anchors are unresolved or tied/i);
  assert.match(record.activity.summary, /temporal envelope boost/i);
  assert.match(record.activity.summary, /symmetric safe headroom/i);
  assert.match(record.activity.summary, /never clip at endpoints/i);
  assert.match(record.activity.summary, /zero net travel/i);
  assert.match(limitations, /1\.24x/);
  assert.match(limitations, /symmetric safe headroom/i);
  assert.match(limitations, /1\.55x/);
  assert.match(limitations, /local fibre length/i);
});

for (const id of ['association-tracts', 'superficial-white-matter']) {
  test(`${id} disclosure cites all 157 endpoint-classified Jülich regions`, async () => {
    const model = createFidelityViewModel({ fidelityIds: [`fidelity.${id}`] }, await catalogPromise);
    const limitations = model.records[0].limitations.map(({ summary }) => summary).join(' ');
    assert.match(limitations, /157 endpoint-classified Jülich-Brain v3\.0\.3 MPM regions \(314 bilateral labels\)/);
    assert.doesNotMatch(limitations, /45 endpoint-classified/);
  });
}

test('anterior-pathway disclosure uses plain glass-brain copy and preserves schematic/modeled status', async () => {
  const model = createFidelityViewModel({ fidelityIds: ['fidelity.anterior-pathway'] }, await catalogPromise);
  const record = model.records[0];
  const limitations = record.limitations.map(({ summary }) => summary).join(' ');

  assert.deepEqual(record.geometry.statuses, ['Schematic']);
  assert.deepEqual(record.activity.statuses, ['Modeled', 'Illustrative']);
  assert.equal(record.reviewed, '2026-12-20');
  assert.doesNotMatch(record.geometry.summary, /LatheGeometry|TubeGeometry|Catmull-Rom/i);
  assert.match(record.geometry.summary, /sculpted continuous sclera-and-cornea shell/i);
  assert.match(record.geometry.summary, /biconvex Fresnel lens/i);
  assert.match(record.geometry.summary, /batched hairline optical rays/i);
  assert.match(record.geometry.summary, /retinal nerve fibre fans/i);
  assert.match(record.geometry.summary, /multi-strand fibrous anterior ribbons/i);
  assert.match(record.geometry.summary, /saddle-shaped chiasm sheath/i);
  assert.match(limitations, /multi-strand fibrous anterior ribbons/i);
  assert.match(limitations, /saddle-shaped chiasm sheath/i);
});

test('lesson-annotations disclosure covers plain opt-in patches, streamline highlights, and no patient-MRI overclaim', async () => {
  const model = createFidelityViewModel({ fidelityIds: ['fidelity.lesson-annotations'] }, await catalogPromise);
  const record = model.records[0];
  const limitations = record.limitations.map(({ summary }) => summary).join(' ');

  assert.deepEqual(record.geometry.statuses, ['Schematic']);
  assert.deepEqual(record.activity.statuses, ['None']);
  assert.equal(record.reviewed, '2026-12-20');
  assert.doesNotMatch(record.geometry.summary, /shader-driven|normal half-space guard|probability patches|calcarine banks/i);
  assert.match(record.geometry.summary, /single shared MNI\/ICBM transform/i);
  assert.match(record.geometry.summary, /default to an in-place translucent halo, subtle 3D rings, and pinpoint/i);
  assert.match(record.geometry.summary, /surface: true/i);
  assert.match(record.geometry.summary, /1\.68x/i);
  assert.match(record.geometry.summary, /facing-direction filter/i);
  assert.match(record.geometry.summary, /mirrored legacy exception/i);
  assert.match(record.geometry.summary, /streamline-segment highlights/i);
  assert.match(record.geometry.summary, /tapered sulcal trough ribbons/i);
  assert.match(record.geometry.summary, /exact MNI label pins/i);
  assert.match(limitations, /not patient MRI lesion masks/i);
  assert.match(limitations, /subject fMRI probability maps/i);
  assert.match(limitations, /not measured functional borders/i);
  assert.match(limitations, /clinical tractography disconnections/i);
});

test('lesson-demos disclosure covers all 9 schematic widgets with no patient/individual-data overclaims', async () => {
  const model = createFidelityViewModel({ fidelityIds: ['fidelity.lesson-demos'] }, await catalogPromise);
  const record = model.records[0];
  const limitations = record.limitations.map(({ summary }) => summary).join(' ');

  assert.deepEqual(record.geometry.statuses, ['Schematic']);
  assert.deepEqual(record.activity.statuses, ['Illustrative']);
  assert.equal(record.activity.direction, 'none');
  assert.equal(record.reviewed, '2026-12-20');
  assert.match(record.geometry.summary, /methods/i);
  assert.match(record.geometry.summary, /cortical-column/i);
  assert.match(record.geometry.summary, /8-channel/i);
  assert.match(record.geometry.summary, /retinotopic/i);
  assert.match(record.geometry.summary, /Gabor/i);
  assert.match(limitations, /not.*patient recordings/i);
  assert.match(limitations, /measured individual cortical magnification/i);
  assert.match(limitations, /diagnostic patient perimetry/i);
});

test('unknown fidelity records fail instead of receiving a reassuring default', async () => {
  const catalog = await catalogPromise;
  assert.throws(
    () => createFidelityViewModel({
      fidelityIds: ['fidelity.unknown'],
      entityIds: [],
    }, catalog),
    /unknown fidelity record/i,
  );
});
