import assert from 'node:assert/strict';
import Ajv2020 from 'ajv/dist/2020.js';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import test from 'node:test';

function loadJson(relativePath) {
  return JSON.parse(fs.readFileSync(new URL(relativePath, import.meta.url), 'utf8'));
}

function runPython(source) {
  return spawnSync(
    'python3',
    ['-c', source],
    { cwd: new URL('..', import.meta.url), encoding: 'utf8' },
  );
}

function runUvPython(source) {
  return spawnSync(
    'uv',
    [
      'run', '--python', '3.13.1', '--offline',
      '--with-requirements', 'tools/assets/requirements.lock',
      'python', '-c', source,
    ],
    { cwd: new URL('..', import.meta.url), encoding: 'utf8' },
  );
}

function runAssetCli(...args) {
  return spawnSync(
    'python3',
    ['-m', 'tools.assets', ...args],
    { cwd: new URL('..', import.meta.url), encoding: 'utf8' },
  );
}

function walkStrings(value, visit) {
  if (typeof value === 'string') {
    visit(value);
  } else if (Array.isArray(value)) {
    value.forEach((entry) => walkStrings(entry, visit));
  } else if (value && typeof value === 'object') {
    Object.values(value).forEach((entry) => walkStrings(entry, visit));
  }
}

const REQUIRED_PHASE_ONE_FILES = [
  '../tools/assets/SPEC.md',
  '../tools/assets/requirements.in',
  '../tools/assets/requirements.lock',
  '../tools/assets/manifest.schema.json',
  '../tools/assets/manifest.json',
  '../tools/assets/__init__.py',
  '../tools/assets/__main__.py',
  '../tools/assets/cli.py',
  '../tools/assets/common.py',
  '../tools/assets/endpoints.py',
];

test('phase-one asset pipeline contract is checked in as one focused package', () => { // Tests INV-1
  for (const relativePath of REQUIRED_PHASE_ONE_FILES) {
    assert.equal(
      fs.existsSync(new URL(relativePath, import.meta.url)),
      true,
      `missing ${relativePath}`,
    );
  }
});

test('manifest inventories every source, pipeline, output, coordinate contract, and rights decision', () => { // Tests INV-2
  const schema = loadJson('../tools/assets/manifest.schema.json');
  const manifest = loadJson('../tools/assets/manifest.json');

  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.deepEqual(schema.required, [
    'schemaVersion', 'environment', 'coordinateFrames', 'sources', 'intermediates',
    'tools', 'pipelines', 'outputs', 'rights', 'limitations',
  ]);
  assert.equal(manifest.schemaVersion, 1);

  const expectedSources = new Set([
    'templateflow-brain-mask', 'julich-mpm', 'julich-terminology-xml', 'julich-hierarchy',
    'julich-v1-left', 'julich-lgn-left', 'templateflow-gm', 'templateflow-wm',
    'hcp1065-tract-archive', 'hcp1065-fib', 'templateflow-carpet',
  ]);
  assert.deepEqual(new Set(manifest.sources.map(({ id }) => id)), expectedSources);
  for (const source of manifest.sources) {
    for (const key of [
      'id', 'filename', 'url', 'bytes', 'sha256', 'dataset', 'version',
      'terms', 'verifiedOn', 'acceptanceRequired', 'redistribution', 'coordinateFrame',
    ]) {
      assert.ok(Object.hasOwn(source, key), `${source.id}.${key}`);
    }
    assert.match(source.url, /^https:\/\//, `${source.id}.url`);
    assert.match(source.sha256, /^[0-9a-f]{64}$/, `${source.id}.sha256`);
    assert.ok(Number.isSafeInteger(source.bytes) && source.bytes > 0, `${source.id}.bytes`);
  }

  assert.deepEqual(
    manifest.intermediates.map(({ id }) => id),
    [
      'or-v1-mask', 'or-lgn-mask', 'swm-seed', 'or-recovered-trk',
      'swm-recovered-trk-gzip', 'swm-recovered-trk-plain',
    ],
  );
  for (const intermediate of manifest.intermediates) {
    assert.match(intermediate.sha256, /^[0-9a-f]{64}$/, `${intermediate.id}.sha256`);
    assert.ok(intermediate.acquisitionEvidence, `${intermediate.id}.acquisitionEvidence`);
    assert.equal(intermediate.redistribution, 'not redistributed', intermediate.id);
  }

  assert.deepEqual(
    manifest.pipelines.map(({ id }) => id),
    ['cortex', 'regions', 'association', 'endpoints', 'optic-radiation', 'swm', 'swm-domains', 'swm-bundles'],
  );
  const domainAudit = manifest.pipelines.find(({ id }) => id === 'swm-domains');
  assert.deepEqual(domainAudit.sourceIds, ['templateflow-carpet']);
  assert.equal(domainAudit.parameters.scope, 'private-source-compartment-screening-only');
  assert.equal(domainAudit.parameters.shippedClassifications, false);
  assert.equal(manifest.outputs.some(({ pipelineId }) => pipelineId === 'swm-domains'), false);
  const bundleAudit = manifest.pipelines.find(({ id }) => id === 'swm-bundles');
  assert.deepEqual(bundleAudit.sourceIds, []);
  assert.equal(bundleAudit.parameters.scope, 'private-population-map-screening-only');
  assert.equal(bundleAudit.parameters.shippedClassifications, false);
  assert.equal(manifest.outputs.some(({ pipelineId }) => pipelineId === 'swm-bundles'), false);
  const regionPipeline = manifest.pipelines.find(({ id }) => id === 'regions');
  assert.deepEqual(regionPipeline.sourceIds, ['julich-mpm', 'julich-terminology-xml', 'julich-hierarchy']);
  const endpointPipeline = manifest.pipelines.find(({ id }) => id === 'endpoints');
  assert.deepEqual(endpointPipeline.sourceIds, ['julich-mpm']);
  assert.equal(endpointPipeline.parameters.maxDistanceMm, 2);
  assert.equal(endpointPipeline.parameters.ambiguityMarginMm, 0.5);
  assert.equal(endpointPipeline.parameters.endpointSemantics, 'unordered-geometry-not-polarity');
  assert.deepEqual(
    manifest.outputs.map(({ id }) => id),
    ['cortical-shell', 'region-manifest', 'julich-region-catalog', 'region-mesh-tree', 'association-tracts', 'optic-radiation', 'swm', 'fibre-endpoints'],
  );
  for (const output of manifest.outputs) {
    assert.match(output.sha256, /^[0-9a-f]{64}$/, `${output.id}.sha256`);
    assert.equal(output.autoReplacePublicAsset, false, output.id);
  }

  assert.equal(manifest.coordinateFrames.anatomy.template, 'MNI152NLin2009cAsym');
  assert.equal(manifest.coordinateFrames.association.template, 'ICBM 2009a Nonlinear Asymmetric');
  assert.equal(manifest.coordinateFrames.orSwm.template, 'ICBM152 nonlinear 2009a');
  assert.equal(manifest.coordinateFrames.orSwm.templateWarp, 'none');
  assert.equal(manifest.coordinateFrames.runtime.transformCount, 1);
  assert.equal(manifest.limitations.opticRadiation.rightGeometry, 'runtime x -> -x mirror of left geometry');
  assert.deepEqual(manifest.limitations.dsiReplayEvidence, {
    opticRadiation: {
      class: '4 materially-different',
      canonicalReplay: '216 raw / 215 retained',
      cleanRepeat: '234 raw / 233 retained',
      recoveredReference: '223 raw / 220 retained',
    },
    swm: {
      class: '3 metric-only',
      replay: '200000 raw / 15000 sampled with different decoded geometry and output bytes',
    },
    exactSourceBuildBinding: 'unresolved',
    varyingInternalStage: 'unresolved',
    currentJsonBoundary: 'byte-exact only from registered recovered TrackVis intermediates through deterministic post-processing',
    replacementAuthorized: false,
    legacyCloseoutDecision: 'brain-atlas-3ct',
    deterministicRetrackingOwner: 'brain-atlas-yum.13',
  });
  assert.equal(
    manifest.tools.find(({ id }) => id === 'dsi-studio').replayStatus,
    'manual legacy replays complete: OR class 4, SWM class 3; no replacement authorized',
  );

  const rightsByOutput = new Map(manifest.rights.map((record) => [record.outputId, record]));
  for (const output of manifest.outputs) {
    const rights = rightsByOutput.get(output.id);
    assert.ok(rights, `rights missing for ${output.id}`);
    assert.equal(rights.blocking, false, `${output.id}.blocking`);
    assert.equal(
      rights.reviewedOn,
      ['julich-region-catalog', 'region-mesh-tree'].includes(output.id) ? '2026-09-06' : '2026-07-22',
      `${output.id}.reviewedOn`,
    );
    assert.ok(rights.obligations.length > 0, `${output.id}.obligations`);
  }

  walkStrings(manifest, (value) => {
    assert.equal(value.includes('/private/'), false, value);
    assert.equal(value.includes('scratchpad'), false, value);
    assert.equal(value.includes('claude-'), false, value);
    assert.equal(value.includes('X-Amz-'), false, value);
  });
});

test('lightweight CLI validates the manifest and exact checked outputs without network access', () => { // Tests INV-3
  const manifestResult = runAssetCli('check-manifest', '--json');
  assert.equal(manifestResult.status, 0, manifestResult.stderr);
  assert.deepEqual(JSON.parse(manifestResult.stdout), {
    command: 'check-manifest',
    manifest: 'tools/assets/manifest.json',
    schemaVersion: 1,
    sources: 11,
    intermediates: 6,
    pipelines: 8,
    outputs: 8,
    rights: 8,
    status: 'ok',
  });

  const currentResult = runAssetCli('verify-current', '--repo', '.', '--json');
  assert.equal(currentResult.status, 0, currentResult.stderr);
  const current = JSON.parse(currentResult.stdout);
  assert.equal(current.command, 'verify-current');
  assert.equal(current.status, 'ok');
  assert.deepEqual(current.verifiedOutputs, [
    'cortical-shell', 'region-manifest', 'julich-region-catalog', 'region-mesh-tree',
    'association-tracts', 'optic-radiation', 'swm', 'fibre-endpoints',
  ]);
  assert.deepEqual(current.structures, {
    association: { fibres: 2880, groups: 16, pointsPerFibre: 40, tracts: 8 },
    corticalShell: { container: 'glTF', version: 2 },
    fibreEndpoints: { associationFibres: 2880, endpoints: 35760, presets: 4, swmFibres: 15000 },
    opticRadiation: { fibres: 220, pointsPerFibre: 64, runtimeMirroredRight: true },
    regions: { catalog: 157, lessonCurrent: 45, meshes: 314 },
    swm: { fibres: 15000, lengths: 15000, localLengths: 15000, pointsPerFibre: 8 },
  });

  const unknownResult = runAssetCli('not-a-command');
  assert.equal(unknownResult.status, 2);
});

test('hash-complete environment lock freezes every direct and transitive package', () => { // Tests INV-6
  const lock = fs.readFileSync(new URL('../tools/assets/requirements.lock', import.meta.url), 'utf8');
  const blocks = [...`${lock}\n__END__`.matchAll(
    /^([a-z0-9-]+)==([^\s\\]+)([\s\S]*?)(?=^[a-z0-9-]+==|^__END__)/gm,
  )];
  assert.deepEqual(
    blocks.map(([, name, version]) => `${name}==${version}`),
    [
      'fast-simplification==0.1.13', 'imageio==2.37.4', 'lazy-loader==0.5',
      'networkx==3.6.1', 'nibabel==5.4.2', 'numpy==2.5.1', 'packaging==26.2',
      'pillow==12.3.0', 'scikit-image==0.26.0', 'scipy==1.18.0',
      'tifffile==2026.7.14', 'trimesh==4.12.2',
    ],
  );
  for (const [, name, , body] of blocks) {
    assert.match(body, /--hash=sha256:[0-9a-f]{64}/, `${name} has no artifact hash`);
  }
  assert.doesNotMatch(lock, /https?:\/\/|--editable|--find-links/);
});

test('byte-exact environment manifest records complete runtime and package trees', () => { // Tests INV-6; Tests FAIL-3
  const manifest = loadJson('../tools/assets/manifest.json');
  assert.match(manifest.environment.python.runtimeTreeSha256, /^[0-9a-f]{64}$/);
  assert.deepEqual(
    Object.keys(manifest.environment.distributionTreeSha256).sort(),
    [
      'fast-simplification', 'imageio', 'lazy-loader', 'networkx', 'nibabel',
      'numpy', 'packaging', 'pillow', 'scikit-image', 'scipy', 'tifffile', 'trimesh',
    ],
  );
  for (const digest of Object.values(manifest.environment.distributionTreeSha256)) {
    assert.match(digest, /^[0-9a-f]{64}$/);
  }

});

test('byte-exact verifier accepts recorded identity and rejects each identity field drift', () => { // Tests INV-6; Tests FAIL-3
  const result = runPython(`
import copy, json
from pathlib import Path
from unittest.mock import patch
from tools.assets.common import ContractError, verify_environment

manifest = json.loads(Path('tools/assets/manifest.json').read_text())
expected = manifest['environment']
identity = {
    'platform': expected['byteExactPlatform'],
    'uv': {key: expected['uv'][key] for key in ('bytes', 'sha256')},
    'python': expected['python'],
    'distributionTreeSha256': expected['distributionTreeSha256'],
}
# Only host measurement is replaced; production comparison remains real.
with patch('tools.assets.common.compute_environment_identity', return_value=identity):
    assert verify_environment(Path('fixture-uv'), manifest) == identity
rejected = 0
for section in identity:
    for field in identity[section]:
        drift = copy.deepcopy(identity)
        drift[section][field] = 'fixture-drift'
        with patch('tools.assets.common.compute_environment_identity', return_value=drift):
            try:
                verify_environment(Path('fixture-uv'), manifest)
            except ContractError:
                rejected += 1
            else:
                raise AssertionError(f'accepted drift: {section}.{field}')
print(json.dumps({'rejected': rejected, 'fields': sum(len(v) for v in identity.values())}))
`);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.ok(report.fields > 20);
  assert.equal(report.rejected, report.fields);
});

test('byte-exact measurement rejects missing, duplicate, and wrong-version packages', () => { // Tests INV-6; Tests FAIL-3
  const result = runPython(`
import json, tempfile
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch
from tools.assets.common import ContractError, compute_environment_identity

manifest = json.loads(Path('tools/assets/manifest.json').read_text())
packages = [SimpleNamespace(metadata={'Name': entry['name']}, version=entry['version'])
            for field in ('directPackages', 'transitivePackages')
            for entry in manifest['environment'][field]]
wrong = [SimpleNamespace(metadata=p.metadata, version='wrong') for p in packages]
cases = [(packages[:-1], 'environment distributions differ'),
         ([*packages, packages[0]], 'duplicate installed distribution'),
         (wrong, 'distribution version mismatch')]
with tempfile.NamedTemporaryFile() as uv:
    for installed, message in cases:
        with patch('tools.assets.common._macos_product', return_value=('fixture', 'fixture')), \
             patch('tools.assets.common.environment_tree_sha256', return_value=('fixture', [])), \
             patch('tools.assets.common.importlib.metadata.distributions', return_value=installed):
            try:
                compute_environment_identity(Path(uv.name), manifest)
            except ContractError as error:
                assert str(error).startswith(message), str(error)
            else:
                raise AssertionError(message)
print(json.dumps({'rejected': len(cases)}))
`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).rejected, 3);
});

test('byte-exact CLI gates every regeneration route before input parsing', () => { // Tests INV-6; Tests FAIL-3
  const result = runPython(`
import contextlib, io, json
from unittest.mock import patch
from tools.assets.cli import main
from tools.assets.common import ContractError

heavy = ['--inputs', 'missing-inputs', '--output', 'missing-output']
post = ['--tracked', 'missing-tracked', '--output', 'missing-output']
dsi = ['--inputs', 'missing-inputs', '--prepared', 'missing-prepared', '--binary', 'missing-binary']
commands = [
    ['environment-preflight', '--uv', 'missing-uv'],
    *[['build', asset, *heavy] for asset in ('cortex', 'regions', 'association')],
    ['build', 'endpoints', *heavy, '--repo', '.'],
    *[['prepare', asset, *heavy] for asset in ('optic-radiation', 'swm')],
    ['postprocess', 'optic-radiation', *post],
    ['postprocess', 'swm', *post, '--inputs', 'missing-inputs'],
    ['audit', 'swm-domains', *heavy, '--repo', '.', '--accept-local-screening-terms'],
    ['audit', 'swm-bundles', *heavy, '--repo', '.', '--accept-local-screening-terms',
     '--masked-mpm', 'missing-mpm', '--domain-records', 'missing-records'],
    *[['dsi-command', asset, *dsi, '--output', 'missing-output', '--log', 'missing-log']
      for asset in ('optic-radiation', 'swm')],
]
for command in commands:
    stderr = io.StringIO()
    with patch('tools.assets.cli.verify_environment', side_effect=ContractError('fixture environment drift')) as gate:
        with contextlib.redirect_stderr(stderr):
            assert main(command) == 1, command
        gate.assert_called_once()
    assert stderr.getvalue().strip() == 'asset pipeline contract error: fixture environment drift', command
print(json.dumps({'rejected': len(commands)}))
`);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(result.stdout).rejected, 13);
});

test('environment-tree framing freezes files and symlinks while rejecting escapes', () => { // Tests INV-6; Tests FAIL-3
  const result = runPython(`
import json
from tools.assets.common import environment_contract_fixtures
print(json.dumps(environment_contract_fixtures(), sort_keys=True))
`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    combined: 'f9d9ce33dc0793ee962f549955ccc8036416da5245e85c5a0d1fb312cf003022',
    directorySymlinkVisited: false,
    empty: '2705bec07b46f87e2e8d28ba568b234d24fa7f98a54f2bf661b33b71a3cb4ea4',
    escapeRejected: true,
    file: '2146eeaa41b193808888cddb5964c1941d71b48b1298670de09e17a2ac877306',
    symlink: '43290baf9f031e1495d692cfc32d301572dac3099b00f4d58460189c7d0ad319',
  });
});

test('shared I/O rejects mutated inputs, symlinks, unexpected files, and unsafe output roots', () => { // Tests INV-3; Tests INV-5; Tests FAIL-1; Tests FAIL-2
  const result = runPython(`
import hashlib, json, os, tempfile
from pathlib import Path
from tools.assets.common import ContractError, require_empty_output_root, resolve_inputs

with tempfile.TemporaryDirectory() as temporary:
    root = Path(temporary)
    inputs = root / 'inputs'
    inputs.mkdir()
    payload = b'verified source'
    source = {
        'id': 'fixture', 'filename': 'source.bin', 'bytes': len(payload),
        'sha256': hashlib.sha256(payload).hexdigest(),
    }
    (inputs / 'source.bin').write_bytes(payload)
    resolved = resolve_inputs(inputs, [source])
    pass_hash = resolved['fixture'].read_bytes() == payload

    (inputs / 'source.bin').write_bytes(b'mutated source')
    try:
        resolve_inputs(inputs, [source])
    except ContractError:
        mutation_rejected = True
    else:
        mutation_rejected = False

    (inputs / 'source.bin').unlink()
    target = root / 'target.bin'
    target.write_bytes(payload)
    os.symlink(target, inputs / 'source.bin')
    try:
        resolve_inputs(inputs, [source])
    except ContractError:
        symlink_rejected = True
    else:
        symlink_rejected = False

    (inputs / 'source.bin').unlink()
    (inputs / 'source.bin').write_bytes(payload)
    (inputs / 'unexpected.bin').write_bytes(b'x')
    try:
        resolve_inputs(inputs, [source])
    except ContractError:
        unexpected_rejected = True
    else:
        unexpected_rejected = False

    output = root / 'output'
    output.mkdir()
    empty_accepted = require_empty_output_root(output, repo_root=root) == output
    (output / 'existing').write_bytes(b'x')
    try:
        require_empty_output_root(output, repo_root=root)
    except ContractError:
        nonempty_rejected = True
    else:
        nonempty_rejected = False

    public = root / 'public'
    public.mkdir()
    try:
        require_empty_output_root(public, repo_root=root)
    except ContractError:
        public_rejected = True
    else:
        public_rejected = False

print(json.dumps({
    'emptyAccepted': empty_accepted,
    'mutationRejected': mutation_rejected,
    'nonemptyRejected': nonempty_rejected,
    'passHash': pass_hash,
    'publicRejected': public_rejected,
    'symlinkRejected': symlink_rejected,
    'unexpectedRejected': unexpected_rejected,
}, sort_keys=True))
`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    emptyAccepted: true,
    mutationRejected: true,
    nonemptyRejected: true,
    passHash: true,
    publicRejected: true,
    symlinkRejected: true,
    unexpectedRejected: true,
  });
});

test('builder CLI exposes explicit input and empty-output roots for each asset', () => { // Tests INV-1; Tests INV-5
  for (const asset of ['cortex', 'regions', 'association', 'endpoints']) {
    const result = runAssetCli('build', asset, '--help');
    assert.equal(result.status, 0, `${asset}: ${result.stderr}`);
    assert.match(result.stdout, /--inputs INPUTS/);
    assert.match(result.stdout, /--output OUTPUT/);
    if (asset === 'endpoints') assert.match(result.stdout, /--repo REPO/);
  }
});

test('cortex and region builders honor forms, affine coordinates, bilateral labels, and output order', () => { // Tests INV-7; Tests INV-9; Tests FAIL-4
  const result = runUvPython(`
import json, tempfile
from pathlib import Path
import nibabel as nib
import numpy as np
from tools.assets.common import ContractError
from tools.assets.cortex import build_cortex_from_image
from tools.assets.regions import build_regions_from_image

with tempfile.TemporaryDirectory() as temporary:
    root = Path(temporary)
    affine = np.eye(4, dtype=np.float64)
    affine[:3, 3] = [-4.0, -5.0, -6.0]

    cortex_data = np.zeros((12, 12, 12), dtype=np.uint8)
    cortex_data[3:9, 3:9, 3:9] = 1
    cortex_image = nib.Nifti1Image(cortex_data, affine)
    cortex_image.header.set_sform(affine, code=4)
    cortex_image.header.set_qform(affine, code=4)
    cortex_input = root / 'cortex.nii.gz'
    nib.save(cortex_image, cortex_input)
    cortex_output = root / 'brain.glb'
    cortex_report = build_cortex_from_image(cortex_input, cortex_output, target_faces=80000)

    conflicting = nib.Nifti1Image(cortex_data, affine)
    conflicting.header.set_sform(affine, code=4)
    changed = affine.copy()
    changed[0, 3] += 1
    conflicting.header.set_qform(changed, code=4)
    conflicting_path = root / 'conflicting.nii.gz'
    nib.save(conflicting, conflicting_path)
    try:
        build_cortex_from_image(conflicting_path, root / 'bad.glb', target_faces=80000)
    except ContractError:
        conflict_rejected = True
    else:
        conflict_rejected = False

    region_data = np.zeros((14, 14, 14), dtype=np.int16)
    region_data[2:7, 3:9, 4:10] = 1
    region_data[8:13, 3:9, 4:10] = 1001
    region_image = nib.Nifti1Image(region_data, affine)
    region_image.header.set_sform(affine, code=1)
    region_image.header.set_qform(affine, code=1)
    region_input = root / 'regions.nii.gz'
    nib.save(region_image, region_input)
    region_output = root / 'regions-output'
    region_output.mkdir()
    catalog = [{
        'id': 'fixture', 'name': 'Fixture →', 'area': 'Area', 'stream': 'early',
        'parent': 'fixture parent', 'color': '#abcdef', 'opacity': 0.15,
        'leftLabel': 1, 'rightLabel': 1001,
    }]
    region_report = build_regions_from_image(
        region_input, region_output, catalog, {'early': {'hue': 172}}, max_faces=6000,
    )
    region_manifest = json.loads((region_output / 'regions.json').read_text())

    print(json.dumps({
    'conflictRejected': conflict_rejected,
    'cortexContainer': cortex_output.read_bytes()[:4].decode('ascii'),
    'cortexFaces': cortex_report['faces'],
    'regionFiles': sorted(path.name for path in region_output.iterdir()),
    'regionIds': [record['id'] for record in region_manifest['regions']],
    'regionMeshes': sorted(region_manifest['regions'][0]['meshes']),
    'regionReportMeshes': region_report['meshes'],
    'regionsEscapeUnicode': b'\\\\u2192' in (region_output / 'regions.json').read_bytes(),
    'regionsTrailingNewline': (region_output / 'regions.json').read_bytes().endswith(b'\\n'),
}, sort_keys=True))
`);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.conflictRejected, true);
  assert.equal(report.cortexContainer, 'glTF');
  assert.ok(report.cortexFaces > 0);
  assert.deepEqual(report.regionFiles, ['fixture_L.obj', 'fixture_R.obj', 'regions.json']);
  assert.deepEqual(report.regionIds, ['fixture']);
  assert.deepEqual(report.regionMeshes, ['L', 'R']);
  assert.equal(report.regionReportMeshes, 2);
  assert.equal(report.regionsEscapeUnicode, true);
  assert.equal(report.regionsTrailingNewline, false);
});

test('Jülich catalog parser preserves licensed hierarchy multiplicity and unresolved regions', () => { // Tests INV-14; Tests FAIL-12
  const result = runUvPython(`
import json, tempfile
from pathlib import Path
from tools.assets.regions import build_julich_catalog

with tempfile.TemporaryDirectory() as temporary:
    root = Path(temporary)
    xml = root / 'regions.xml'
    xml.write_text('''<JulichBrainAtlas version="3.0"><Structures numStructures="3">
      <Structure num="0" id="10" leftgrayvalue="1" rightgrayvalue="1001" color="rgb(1,2,3)">Area A</Structure>
      <Structure num="1" id="20" leftgrayvalue="2" rightgrayvalue="1002" color="rgb(4,5,6)">SF (Amygdala)</Structure>
      <Structure num="2" id="30" leftgrayvalue="3" rightgrayvalue="1003" color="rgb(7,8,9)">Missing (GapMap)</Structure>
    </Structures></JulichBrainAtlas>''', encoding='utf-8')
    hierarchy = root / 'hierarchy.json'
    hierarchy.write_text(json.dumps({'name': 'fixture', 'properties': {'version': '3.0', 'regions': [{
        'name': 'root', 'children': [
            {'name': 'Area A', 'arealabel': 'A', 'children': []},
            {'name': 'group', 'children': [
                {'name': 'SF (Amygdala)', 'arealabel': 'SF', 'children': []},
                {'name': 'SF (Amygdala)', 'arealabel': 'SF', 'children': []},
            ]},
        ],
    }]}}), encoding='utf-8')
    featured = [{
        'id': 'current-a', 'name': 'Current A', 'area': 'A', 'stream': 'early',
        'parent': 'fixture', 'color': '#abcdef', 'opacity': 0.15,
        'leftLabel': 1, 'rightLabel': 1001,
    }]
    catalog = build_julich_catalog(
        xml, hierarchy, featured, {'3': 'Missing'}, expected_regions=3,
    )
    print(json.dumps(catalog, sort_keys=True))
`);
  assert.equal(result.status, 0, result.stderr);
  const records = JSON.parse(result.stdout);
  assert.deepEqual(records.map(({ id }) => id), ['current-a', 'julich-002', 'julich-003']);
  assert.equal(records[0].catalogStatus, 'lesson-current');
  assert.equal(records[1].hierarchyPaths.length, 2, 'duplicate licensed paths stay duplicated');
  assert.equal(records[2].hierarchyStatus, 'unresolved');
  assert.equal(records[2].gapMap, true);
  assert.deepEqual(records.map(({ leftLabel, rightLabel }) => rightLabel - leftLabel), [1000, 1000, 1000]);
});

test('complete Jülich builder emits legacy manifest plus lazy full catalog and meshes', () => { // Tests INV-14
  const result = runUvPython(`
import json, tempfile
from pathlib import Path
import nibabel as nib
import numpy as np
from tools.assets.regions import build_complete_regions_from_image

with tempfile.TemporaryDirectory() as temporary:
    root = Path(temporary)
    affine = np.eye(4)
    data = np.zeros((16, 16, 16), dtype=np.int16)
    data[2:7, 2:7, 2:7] = 1
    data[9:14, 2:7, 2:7] = 1001
    data[2:7, 9:14, 2:7] = 2
    data[9:14, 9:14, 2:7] = 1002
    image = nib.Nifti1Image(data, affine)
    image.header.set_sform(affine, code=1)
    image.header.set_qform(affine, code=1)
    source = root / 'regions.nii.gz'
    nib.save(image, source)
    output = root / 'output'
    output.mkdir()
    catalog = [
      {'id': 'current', 'entityId': 'region.current', 'name': 'Current', 'atlasId': 'A',
       'sourceName': 'Area A', 'sourceId': '10', 'leftLabel': 1, 'rightLabel': 1001,
       'catalogStatus': 'lesson-current', 'gapMap': False, 'hierarchyStatus': 'mapped',
       'hierarchyPaths': [['root']], 'stream': 'early', 'parent': 'root',
       'color': '#abcdef', 'opacity': 0.15},
      {'id': 'julich-002', 'entityId': 'region.julich-002', 'name': 'Area B', 'atlasId': 'B',
       'sourceName': 'Area B', 'sourceId': '20', 'leftLabel': 2, 'rightLabel': 1002,
       'catalogStatus': 'atlas-available', 'gapMap': False, 'hierarchyStatus': 'mapped',
       'hierarchyPaths': [['root']], 'stream': 'atlas-root', 'parent': 'root',
       'color': '#123456', 'opacity': 0.1},
    ]
    report = build_complete_regions_from_image(
      source, output, catalog, {'early': {'hue': 172}}, max_faces=6000,
    )
    legacy = json.loads((output / 'regions.json').read_text())
    complete = json.loads((output / 'julich_regions.json').read_text())
    print(json.dumps({
      'files': sorted(path.name for path in output.iterdir()),
      'legacy': [region['id'] for region in legacy['regions']],
      'complete': [region['id'] for region in complete['regions']],
      'report': report,
    }, sort_keys=True))
`);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.deepEqual(report.files, [
    'current_L.obj', 'current_R.obj', 'julich-002_L.obj', 'julich-002_R.obj',
    'julich_regions.json', 'regions.json',
  ]);
  assert.deepEqual(report.legacy, ['current']);
  assert.deepEqual(report.complete, ['current', 'julich-002']);
  assert.deepEqual(report.report, { regions: 2, meshes: 4, lessonCurrentRegions: 1 });
});

test('association builder uses standard archive/TRK parsing, one seeded RNG, resampling, and non-biological storage order', () => { // Tests INV-3; Tests INV-4; Tests INV-7; Tests FAIL-10
  const result = runUvPython(`
import gzip, json, tempfile, zipfile
from pathlib import Path
import nibabel as nib
import numpy as np
from tools.assets.association import build_association_from_archive

with tempfile.TemporaryDirectory() as temporary:
    root = Path(temporary)
    tractogram_path = root / 'source.trk'
    streamlines = [
        np.array([[0., 9., 0.], [0., 5., 0.], [0., 1., 0.]], dtype=np.float32),
        np.array([[1., 1., 0.], [1., 5., 0.], [1., 9., 0.]], dtype=np.float32),
        np.array([[2., 4., 0.], [2., 4., 0.]], dtype=np.float32),
    ]
    tractogram = nib.streamlines.Tractogram(streamlines, affine_to_rasmm=np.eye(4))
    nib.streamlines.save(tractogram, tractogram_path)
    compressed = gzip.compress(tractogram_path.read_bytes(), mtime=0)
    archive = root / 'source.zip'
    with zipfile.ZipFile(archive, 'w') as handle:
        handle.writestr('association/FIX_L.trk.gz', compressed)
        handle.writestr('association/FIX_R.trk.gz', compressed)

    catalog = [{
        'id': 'fixture', 'name': 'Fixture', 'stream': 'test', 'color': '#abcdef',
        'archiveMembers': {
            'L': 'association/FIX_L.trk.gz',
            'R': 'association/FIX_R.trk.gz',
        },
    }]
    first = root / 'first.json'
    second = root / 'second.json'
    report = build_association_from_archive(
        archive, first, catalog, fibres_per_group=3, points_per_fibre=4, seed=0,
    )
    build_association_from_archive(
        archive, second, catalog, fibres_per_group=3, points_per_fibre=4, seed=0,
    )
    payload = json.loads(first.read_text())
    fibres = payload['tracts'][0]['L'] + payload['tracts'][0]['R']

    print(json.dumps({
    'deterministicBytes': first.read_bytes() == second.read_bytes(),
    'fibres': report['fibres'],
    'groups': report['groups'],
    'keys': list(payload['tracts'][0]),
    'points': sorted({len(fibre) for fibre in fibres}),
    'posteriorFirst': all(fibre[0][1] <= fibre[-1][1] for fibre in fibres),
    'trailingNewline': first.read_bytes().endswith(b'\\n'),
    'zeroRepeats': any(len({tuple(point) for point in fibre}) == 1 for fibre in fibres),
}, sort_keys=True))
`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    deterministicBytes: true,
    fibres: 6,
    groups: 2,
    keys: ['id', 'name', 'stream', 'color', 'np', 'L', 'R'],
    points: [4],
    posteriorFirst: true,
    trailingNewline: false,
    zeroRepeats: true,
  });
});

test('preparation CLI exposes explicit source and empty-output roots for OR and SWM', () => { // Tests INV-1; Tests INV-5
  for (const asset of ['optic-radiation', 'swm']) {
    const result = runAssetCli('prepare', asset, '--help');
    assert.equal(result.status, 0, `${asset}: ${result.stderr}`);
    assert.match(result.stdout, /--inputs INPUTS/);
    assert.match(result.stdout, /--output OUTPUT/);
  }
});

test('OR masks and SWM seed use exact inclusive/strict thresholds, morphology, and code-4 forms', () => { // Tests INV-7; Tests INV-9; Tests FAIL-4
  const result = runUvPython(`
import json, tempfile
from pathlib import Path
import nibabel as nib
import numpy as np
from tools.assets.optic_radiation import prepare_or_masks
from tools.assets.swm import prepare_swm_seed

with tempfile.TemporaryDirectory() as temporary:
    root = Path(temporary)
    affine = np.eye(4, dtype=np.float64)
    affine[:3, 3] = [-2.0, -3.0, -4.0]

    v1 = np.zeros((7, 7, 7), dtype=np.float32)
    v1[1, 1, 1] = 1.0
    v1[2, 2, 2] = 0.25
    lgn = np.zeros_like(v1)
    lgn[4, 4, 4] = 2.0
    lgn[5, 5, 5] = 0.2
    for name, data in [('v1.nii.gz', v1), ('lgn.nii.gz', lgn)]:
        image = nib.Nifti1Image(data, affine)
        image.header.set_sform(affine, code=1)
        image.header.set_qform(affine, code=1)
        nib.save(image, root / name)
    or_output = root / 'or-output'
    or_output.mkdir()
    or_report = prepare_or_masks(root / 'v1.nii.gz', root / 'lgn.nii.gz', or_output)
    v1_mask = nib.load(or_output / 'v1_L_mni.nii.gz')
    lgn_mask = nib.load(or_output / 'lgn_L_mni.nii.gz')

    wm = np.zeros((9, 9, 9), dtype=np.float32)
    gm = np.zeros_like(wm)
    wm[2:7, 2:7, 2:7] = 0.6
    gm[4, 4, 4] = 0.6
    for name, data in [('wm.nii.gz', wm), ('gm.nii.gz', gm)]:
        image = nib.Nifti1Image(data, affine)
        image.header.set_sform(affine, code=4)
        image.header.set_qform(affine, code=4)
        nib.save(image, root / name)
    swm_output = root / 'swm-output'
    swm_output.mkdir()
    swm_report = prepare_swm_seed(root / 'wm.nii.gz', root / 'gm.nii.gz', swm_output)
    swm_seed = nib.load(swm_output / 'swm_shell_mni.nii.gz')

    print(json.dumps({
        'lgnVoxels': int(np.asarray(lgn_mask.dataobj).sum()),
        'orReport': or_report,
        'orForms': [int(v1_mask.header['qform_code']), int(v1_mask.header['sform_code'])],
        'swmForms': [int(swm_seed.header['qform_code']), int(swm_seed.header['sform_code'])],
        'swmReport': swm_report,
        'swmVoxels': int(np.asarray(swm_seed.dataobj).sum()),
        'v1Voxels': int(np.asarray(v1_mask.dataobj).sum()),
    }, sort_keys=True))
`);
  assert.equal(result.status, 0, result.stderr);
  const report = JSON.parse(result.stdout);
  assert.equal(report.v1Voxels, 2);
  assert.equal(report.lgnVoxels, 2);
  assert.deepEqual(report.orForms, [4, 4]);
  assert.deepEqual(report.orReport, { lgnVoxels: 2, v1Voxels: 2 });
  assert.deepEqual(report.swmForms, [4, 4]);
  assert.equal(report.swmReport.voxels, report.swmVoxels);
  assert.ok(report.swmVoxels > 1);
});

test('post-processing CLI keeps tracked intermediates explicit and outputs isolated', () => { // Tests INV-1; Tests INV-5
  const opticRadiation = runAssetCli('postprocess', 'optic-radiation', '--help');
  assert.equal(opticRadiation.status, 0, opticRadiation.stderr);
  assert.match(opticRadiation.stdout, /--tracked TRACKED/);
  assert.match(opticRadiation.stdout, /--output OUTPUT/);

  const swm = runAssetCli('postprocess', 'swm', '--help');
  assert.equal(swm.status, 0, swm.stderr);
  assert.match(swm.stdout, /--inputs INPUTS/);
  assert.match(swm.stdout, /--tracked TRACKED/);
  assert.match(swm.stdout, /--output OUTPUT/);
});

test('OR and SWM post-processing handles plain/gzip TRK, endpoints, boundaries, sampling, len, and lloc', () => { // Tests INV-4; Tests INV-7; Tests FAIL-4
  const result = runUvPython(`
import gzip, json, tempfile
from pathlib import Path
import nibabel as nib
import numpy as np
from tools.assets.optic_radiation import load_trackvis, postprocess_or_trackvis
from tools.assets.swm import postprocess_swm_trackvis

with tempfile.TemporaryDirectory() as temporary:
    root = Path(temporary)
    affine = np.eye(4, dtype=np.float64)
    or_streamlines = [
        np.array([[0., 4., 0.], [0., 0., 0.]], dtype=np.float32),
        np.array([[0., 0., 0.], [0., 10., 0.]], dtype=np.float32),
        np.array([[8., 0., 0.], [0., 10., 0.]], dtype=np.float32),
        np.array([[0., 0., 0.], [10., 0., 0.]], dtype=np.float32),
    ]
    or_trk = root / 'or.trk'
    nib.streamlines.save(nib.streamlines.Tractogram(or_streamlines, affine_to_rasmm=affine), or_trk)
    or_gzip = root / 'or-gzip.trk'
    or_gzip.write_bytes(gzip.compress(or_trk.read_bytes(), mtime=0))
    plain_loaded = load_trackvis(or_trk, require_registered_header=False)
    gzip_loaded = load_trackvis(or_gzip, require_registered_header=False)
    or_output = root / 'or.json'
    or_report = postprocess_or_trackvis(
        or_trk, or_output, point_count=4, centroid=np.array([0., 0., 0.]),
        max_distance=5.0, require_registered_header=False,
    )
    or_payload = json.loads(or_output.read_text())

    gm = np.zeros((30, 30, 30), dtype=np.float32)
    for point in [(2,2,2),(10,2,2),(3,3,3),(12,3,3),(1,20,1),(1,20,25)]:
        gm[point] = 1.0
    gm_image = nib.Nifti1Image(gm, affine)
    gm_image.header.set_sform(affine, code=4)
    gm_image.header.set_qform(affine, code=4)
    gm_path = root / 'gm.nii.gz'
    nib.save(gm_image, gm_path)
    swm_streamlines = [
        np.array([[2.,2.,2.],[10.,2.,2.]], dtype=np.float32),
        np.array([[3.,3.,3.],[12.,3.,3.]], dtype=np.float32),
        np.array([[1.,20.,1.],[25.,20.,1.],[1.,20.,1.],[1.,20.,25.]], dtype=np.float32),
    ]
    swm_trk = root / 'swm.trk'
    nib.streamlines.save(nib.streamlines.Tractogram(swm_streamlines, affine_to_rasmm=affine), swm_trk)
    swm_output = root / 'swm.json'
    swm_report = postprocess_swm_trackvis(
        gm_path, swm_trk, swm_output, sample_count=2, points_per_fibre=4,
        require_registered_header=False,
    )
    swm_payload = json.loads(swm_output.read_text())

    print(json.dumps({
        'gzipEqualsPlain': all(np.array_equal(a, b) for a, b in zip(plain_loaded.streamlines, gzip_loaded.streamlines)),
        'orFibres': len(or_payload['fibres']),
        'orKeys': list(or_payload),
        'orPoints': sorted({len(fibre) for fibre in or_payload['fibres']}),
        'orReport': or_report,
        'swmLengths': sorted(swm_payload['len']),
        'swmLocalLengths': sorted(swm_payload['lloc']),
        'swmPoints': sorted({len(fibre) for fibre in swm_payload['fibres']}),
        'swmReport': swm_report,
    }, sort_keys=True))
`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    gzipEqualsPlain: true,
    orFibres: 3,
    orKeys: ['n', 'np', 'space', 'fibres', 'source'],
    orPoints: [4],
    orReport: { inputFibres: 4, removed: 1, retained: 3 },
    swmLengths: [8, 9],
    swmLocalLengths: [8.5, 8.5],
    swmPoints: [4],
    swmReport: { endpointEligible: 3, inputFibres: 3, lengthEligible: 2, retainedPopulation: 2, sampled: 2 },
  });
});

test('DSI command rendering freezes invocation/script bytes and has no execution path', () => { // Tests INV-8; Tests FAIL-5
  const result = runPython(`
import json
from pathlib import Path
from tools.assets.dsi import dsi_invocation_sha256, render_dsi_wrapper
argv = ['/tmp/dsi studio', '--action=trk', '--source=/tmp/a b', "--output=/tmp/o'k"]
script = render_dsi_wrapper(
    argv,
    [('a' * 64, Path('/tmp/dsi studio')), ('b' * 64, Path('/tmp/a b'))],
    Path("/tmp/o'k"),
    Path('/tmp/log ü.txt'),
)
print(json.dumps({
    'invocation': dsi_invocation_sha256(argv),
    'scriptBytes': len(script.encode('utf-8')),
    'scriptSha256': __import__('hashlib').sha256(script.encode('utf-8')).hexdigest(),
    'receiptV2': 'BRAIN_ATLAS_REPLAY_RECEIPT_V2_START' in script and 'BRAIN_ATLAS_REPLAY_RECEIPT_V2_END' in script,
    'ignoredOptionGuard': 'not used/recognized' in script,
    'trailingNewline': script.endswith('\\n') and not script.endswith('\\n\\n'),
}, sort_keys=True))
`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    ignoredOptionGuard: true,
    invocation: '64c2dd7e38fb557853ca2a190cec096658c19b731fc22e7fb9914084eddb07d1',
    receiptV2: true,
    scriptBytes: 2701,
    scriptSha256: '38b28d6e43dffb2f00b01b36e50af7a10e981ec2330b6866666ef577e554badb',
    trailingNewline: true,
  });

  const guard = runPython(`
import hashlib, json, subprocess, tempfile
from pathlib import Path
from tools.assets.dsi import render_dsi_wrapper
with tempfile.TemporaryDirectory() as temporary:
    root = Path(temporary)
    dummy = root / 'dummy-dsi'
    dummy.write_text("#!/bin/bash\\nprintf '%s\\\\n' '--ignored is not used/recognized.'\\n")
    dummy.chmod(0o700)
    output = root / 'output.trk'
    log = root / 'replay.log'
    wrapper = root / 'wrapper.sh'
    digest = hashlib.sha256(dummy.read_bytes()).hexdigest()
    wrapper.write_text(render_dsi_wrapper([str(dummy)], [(digest, dummy)], output, log))
    completed = subprocess.run(['/bin/bash', str(wrapper)], cwd=root, capture_output=True, text=True)
    print(json.dumps({
        'exitStatus': completed.returncode,
        'receiptStart': log.read_text().startswith('BRAIN_ATLAS_REPLAY_RECEIPT_V2_START\\n'),
        'receiptEnd': 'BRAIN_ATLAS_REPLAY_RECEIPT_V2_END\\n' in log.read_text(),
    }, sort_keys=True))
`);
  assert.equal(guard.status, 0, guard.stderr);
  assert.deepEqual(JSON.parse(guard.stdout), {
    exitStatus: 64,
    receiptEnd: true,
    receiptStart: true,
  });

  for (const path of fs.readdirSync(new URL('../tools/assets', import.meta.url))) {
    if (!path.endsWith('.py')) continue;
    const source = fs.readFileSync(new URL(`../tools/assets/${path}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /\bsubprocess\b|os\.system\s*\(|Popen\s*\(/, path);
  }

  for (const asset of ['optic-radiation', 'swm']) {
    const help = runAssetCli('dsi-command', asset, '--help');
    assert.equal(help.status, 0, `${asset}: ${help.stderr}`);
    for (const option of ['--inputs', '--prepared', '--output', '--log', '--binary']) {
      assert.ok(help.stdout.includes(option), `${asset}: ${option}`);
    }
  }
});

test('replay classification and evidence schema freeze hard closeout consequences', () => { // Tests INV-8; Tests INV-11; Tests FAIL-6
  const result = runUvPython(`
import json, tempfile
from pathlib import Path
from tools.assets.replay import _explicit_parameters, _parse_execution_receipt, _parse_log, classify_replay
with tempfile.TemporaryDirectory() as temporary:
    log = Path(temporary) / 'replay.log'
    tracked = Path('/tmp/output.trk')
    log.write_text('DSI identity\\n\\x1b[0;32maction\\x1b[0m=trk\\n├──thread_count=6\\n├──random_seed=0\\n├──source=/tmp/source.fz\\n├──output=/tmp/output.trk\\n216 tracts are generated using 300006 seeds.\\n')
    parameters, warnings = _parse_log(log, tracked)
    receipt_log = Path(temporary) / 'receipt.log'
    receipt_log.write_text(
        'BRAIN_ATLAS_REPLAY_RECEIPT_V2_START\\n'
        'BRAIN_ATLAS_STARTED_UTC=2026-07-22T21:00:00Z\\n'
        'BRAIN_ATLAS_WORKING_DIRECTORY=/tmp/replay work\\n'
        'BRAIN_ATLAS_OS_VERSION=26.5.1\\n'
        'BRAIN_ATLAS_KERNEL=Darwin 25.5.0\\n'
        'BRAIN_ATLAS_MACHINE=arm64\\n'
        'BRAIN_ATLAS_BASH_VERSION=3.2.57(1)-release\\n'
        'BRAIN_ATLAS_THREAD_ENV_OMP_NUM_THREADS=<unset>\\n'
        'BRAIN_ATLAS_THREAD_ENV_OPENBLAS_NUM_THREADS=1\\n'
        'BRAIN_ATLAS_THREAD_ENV_VECLIB_MAXIMUM_THREADS=<unset>\\n'
        'BRAIN_ATLAS_THREAD_ENV_MKL_NUM_THREADS=<unset>\\n'
        'BRAIN_ATLAS_THREAD_ENV_NUMEXPR_NUM_THREADS=<unset>\\n'
        'BRAIN_ATLAS_CHECK_COUNT=2\\n'
        f'BRAIN_ATLAS_CHECK_0_SHA256={"a" * 64}\\n'
        f'BRAIN_ATLAS_CHECK_1_SHA256={"b" * 64}\\n'
        'BRAIN_ATLAS_REPLAY_RECEIPT_V2_BODY\\n'
        'DSI identity\\naction=trk\\nthread_count=6\\nrandom_seed=0\\nsource=/tmp/source.fz\\n'
        'output=/tmp/output.trk\\n216 tracts are generated using 300006 seeds.\\n\\n'
        'BRAIN_ATLAS_REPLAY_RECEIPT_V2_END\\n'
        'BRAIN_ATLAS_ENDED_UTC=2026-07-22T21:00:03Z\\n'
        'BRAIN_ATLAS_EXIT_STATUS=0\\n'
    )
    receipt = _parse_execution_receipt(receipt_log, ['a' * 64, 'b' * 64])
    receipt_parameters, receipt_warnings = _parse_log(receipt_log, tracked)
    explicit = _explicit_parameters(['/tmp/dsi', '--thread_count=6', '--output=/tmp/output.trk'])
    log.write_text('DSI identity\\n\\x1b[1;31m❗--bias_field_correction is not used/recognized. \\x1b[0m\\n')
    try:
        _parse_log(log, tracked)
        unrecognized = 'accepted'
    except Exception as error:
        unrecognized = f'{type(error).__name__}: {error}'
print(json.dumps({
    'byte': classify_replay(True, True, True, True, True),
    'decoded': classify_replay(False, False, True, True, True),
    'metric': classify_replay(False, False, False, True, True),
    'metricShape': classify_replay(False, False, False, False, True),
    'material': classify_replay(False, False, False, False, False),
    'log': parameters,
    'receipt': receipt,
    'receiptLog': receipt_parameters,
    'explicit': explicit,
    'unrecognized': unrecognized,
}, sort_keys=True))
`);
  assert.equal(result.status, 0, result.stderr);
  const schemaV1 = loadJson('../tools/assets/replay-evidence-v1.schema.json');
  const schema = loadJson('../tools/assets/replay-evidence.schema.json');
  assert.equal(schemaV1.properties.schemaVersion.const, 1);
  assert.equal(schema.$schema, 'https://json-schema.org/draft/2020-12/schema');
  assert.equal(schema.properties.schemaVersion.const, 2);
  assert.deepEqual(schema.required, ['schemaVersion', 'asset', 'classification', 'environment', 'invocation', 'execution', 'trackvis', 'postprocess', 'retention']);
  const evidenceFixture = loadJson('../test/fixtures/asset-replay-evidence-v2.json');
  const validateEvidence = new Ajv2020({ allErrors: true, strict: true }).compile(schema);
  assert.equal(validateEvidence(evidenceFixture), true, JSON.stringify(validateEvidence.errors));
  const internalValidation = runUvPython(`
import json
from pathlib import Path
from tools.assets.replay import _validate_evidence
evidence = json.loads(Path('test/fixtures/asset-replay-evidence-v2.json').read_text())
_validate_evidence(evidence)
print('valid')
`);
  assert.equal(internalValidation.status, 0, internalValidation.stderr);
  assert.equal(internalValidation.stdout.trim(), 'valid');
  assert.deepEqual(JSON.parse(result.stdout), {
    byte: { id: 1, name: 'byte-exact', closeout: 'allowed-without-new-decision' },
    decoded: { id: 2, name: 'decoded-exact-order-drift', closeout: 'human-decision-required' },
    explicit: {
      randomSeed: { passed: false, value: null },
      threadCount: { passed: true, value: '6' },
    },
    log: {
      emittedIdentity: 'DSI identity',
      generatedTracts: 216,
      output: '/tmp/output.trk',
      random_seed: '0',
      source: '/tmp/source.fz',
      thread_count: '6',
      usedSeeds: 300006,
    },
    material: { id: 4, name: 'materially-different', closeout: 'blocked' },
    metric: { id: 3, name: 'metric-only', closeout: 'human-decision-required' },
    receipt: {
      bashVersion: '3.2.57(1)-release',
      checkSha256: ['a'.repeat(64), 'b'.repeat(64)],
      endedUtc: '2026-07-22T21:00:03Z',
      exitStatus: 0,
      kernel: 'Darwin 25.5.0',
      machine: 'arm64',
      osVersion: '26.5.1',
      startedUtc: '2026-07-22T21:00:00Z',
      threadEnvironment: {
        MKL_NUM_THREADS: '<unset>',
        NUMEXPR_NUM_THREADS: '<unset>',
        OMP_NUM_THREADS: '<unset>',
        OPENBLAS_NUM_THREADS: '1',
        VECLIB_MAXIMUM_THREADS: '<unset>',
      },
      version: 2,
      workingDirectory: '/tmp/replay work',
    },
    receiptLog: {
      emittedIdentity: 'DSI identity',
      generatedTracts: 216,
      output: '/tmp/output.trk',
      random_seed: '0',
      source: '/tmp/source.fz',
      thread_count: '6',
      usedSeeds: 300006,
    },
    metricShape: { id: 3, name: 'metric-only', closeout: 'human-decision-required' },
    unrecognized: 'ContractError: DSI log reports an unused or unrecognized option',
  });

  for (const asset of ['optic-radiation', 'swm']) {
    const help = runAssetCli('verify-replay', asset, '--help');
    assert.equal(help.status, 0, `${asset}: ${help.stderr}`);
    for (const option of ['--inputs', '--prepared', '--tracked', '--log', '--script', '--evidence']) {
      assert.ok(help.stdout.includes(option), `${asset}: ${option}`);
    }
  }
});

test('frozen equality algorithms match independently calculated literal fixtures', () => { // Tests INV-4
  const result = runPython(`
import json
from tools.assets.common import contract_fixture_hashes
print(json.dumps(contract_fixture_hashes(), sort_keys=True))
`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), {
    trackvis: {
      duplicate: {
        multiset: 'ffcddbf03d19b0d4f36b52a2eb135d9106853c40fd55afaed60558dbe3dab1f8',
        order: '119bda5cb26ef84af6f0e6f6d16826142d2ebf9e7f2447e849f02f65a7233895',
      },
      empty: {
        multiset: '4f81276d937f5915a080bb4c6b6f433b46400a9ffcf447a6ce0da5d1f95c5e9f',
        order: '509e3f33ab13ebce2dcc4ed882238af0411452e1718a69f9c41c36c369fbccc6',
      },
      one: {
        multiset: '017fb87ccb17b4df602ada3866f70df80cc63580d78211a918858e2d4a97c929',
        order: '30148b07d3306e64128822d23db3b44b41e78778430b5b5d5ec7d356d455f0e0',
      },
      reversed: {
        multiset: '017fb87ccb17b4df602ada3866f70df80cc63580d78211a918858e2d4a97c929',
        order: '1c3f342912b0a2c5f761d99f194ba2deff9affc866392df76a3270dff5795cc0',
      },
      two: {
        multiset: 'c1da12c441d2d67efd1bdf628eb6efa2c8dec3ef2e9dbdb824b340b30ad005df',
        order: '113bb4f7170b7fa26bb089398e9d384823cf680f7284ca52c00227f63f9720d4',
      },
      twoReordered: {
        multiset: 'c1da12c441d2d67efd1bdf628eb6efa2c8dec3ef2e9dbdb824b340b30ad005df',
        order: '9586b893ef97efda80b95008da586d098530ffd1ab0377c7e8f46848d358fd0e',
      },
    },
    trees: {
      changed: '90f1c854e22aeb0eee12c5e5e4288c913a64202331dddb3173509a41cd4da990',
      empty: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      extra: 'fd2684d22fb9338394d499c13aa0a9f69696c0d4a17f4e885a0c6d1c177dba26',
      missing: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      nested: '8bfde92cadacd32b8b4e4615a8b92cd9fb91ca6020a9ef3b7097faff6de58e96',
      one: '71d39949a39f8177ab3d728e94a283a8005f9a5c73ca0807252d2b1351793c0d',
    },
  });

  const specification = fs.readFileSync(new URL('../tools/assets/SPEC.md', import.meta.url), 'utf8');
  for (const requiredText of [
    'INV-1', 'INV-2', 'INV-3', 'INV-4', 'FAIL-1',
    'brain-atlas/trk-order/v1\\0', 'brain-atlas/trk-multiset/v1\\0',
    'compact fibre JSON', 'regions.json', 'OBJ', 'NIfTI', 'GLB',
    'DSI Studio is never launched',
  ]) {
    assert.ok(specification.includes(requiredText), requiredText);
  }
});

test('manifest schema and validate_manifest enforce packed and generatorOutput identities', () => { // Tests INV-2; Tests INV-9
  const schema = loadJson('../tools/assets/manifest.schema.json');
  const manifest = loadJson('../tools/assets/manifest.json');
  const validate = new Ajv2020({
    allErrors: true,
    strict: true,
    formats: { date: /^\d{4}-\d{2}-\d{2}$/ },
  }).compile(schema);
  assert.equal(validate(manifest), true, JSON.stringify(validate.errors));

  const removals = [
    ['region-mesh-tree', 'defaultBundle'],
    ['region-mesh-tree', 'generatorOutput'],
    ['region-manifest', 'generatorOutput'],
    ['julich-region-catalog', 'generatorOutput'],
    ['association-tracts', 'binary'],
    ['association-tracts', 'geometrySha256'],
    ['association-tracts', 'generatorOutput'],
    ['optic-radiation', 'binary'],
    ['optic-radiation', 'geometrySha256'],
    ['optic-radiation', 'generatorOutput'],
    ['swm', 'binary'],
    ['swm', 'geometrySha256'],
    ['swm', 'generatorOutput'],
  ];

  for (const [outputId, field] of removals) {
    const mutated = structuredClone(manifest);
    const target = mutated.outputs.find((entry) => entry.id === outputId);
    delete target[field];
    assert.equal(validate(mutated), false, `schema accepted missing ${outputId}.${field}`);
  }

  const pyResult = runPython(`
import copy, json, tempfile
from pathlib import Path
from tools.assets.common import ContractError, DEFAULT_SCHEMA, validate_manifest

manifest = json.loads(Path('tools/assets/manifest.json').read_text(encoding='utf-8'))
removals = json.loads(${JSON.stringify(JSON.stringify(removals))})
with tempfile.TemporaryDirectory() as temporary:
    root = Path(temporary)
    for idx, (output_id, field) in enumerate(removals):
        mutated = copy.deepcopy(manifest)
        for entry in mutated['outputs']:
            if entry['id'] == output_id:
                del entry[field]
        lock = mutated['environment']['lock']
        lock_file = Path(lock['path'])
        # Preserve valid lock path resolution by pointing validate_manifest's parent lookup at repo root
        temp_manifest = root / f'manifest_{idx}.json'
        temp_manifest.write_text(json.dumps(mutated), encoding='utf-8')
        # Patch lock path lookup via symlinked repo layout
        sub = root / f'case_{idx}' / 'tools' / 'assets'
        sub.mkdir(parents=True)
        (sub / 'manifest.json').write_text(json.dumps(mutated), encoding='utf-8')
        (root / f'case_{idx}' / 'tools' / 'assets' / 'requirements.lock').write_bytes(lock_file.read_bytes())
        try:
            validate_manifest(sub / 'manifest.json', DEFAULT_SCHEMA)
        except ContractError:
            pass
        else:
            raise AssertionError(f'validate_manifest accepted missing {output_id}.{field}')
print(json.dumps({'rejected': len(removals)}))
`);
  assert.equal(pyResult.status, 0, pyResult.stderr);
  assert.equal(JSON.parse(pyResult.stdout).rejected, removals.length);
});

test('builder and postprocess commands verify generatorOutput rather than packed runtime hashes', () => { // Tests INV-4; Tests INV-9
  const result = runUvPython(`
import argparse, copy, hashlib, json, tempfile
from pathlib import Path
from unittest.mock import patch
from tools.assets.cli import _run_builder, _run_postprocess
from tools.assets.common import ContractError, sha256_file, tree_records_sha256

manifest = json.loads(Path('tools/assets/manifest.json').read_text(encoding='utf-8'))

with tempfile.TemporaryDirectory() as temporary:
    root = Path(temporary)
    inputs_dir = root / 'inputs'
    inputs_dir.mkdir()

    # Create synthetic pre-packing outputs with distinct hashes from packed public/ assets
    regions_json_bytes = b'{"space":"MNI","source":"fixture","streams":{},"regions":[]}\\n'
    julich_json_bytes = b'{"regions":[]}\\n'
    obj_entries = [(f'r_{i:03d}_{"L" if i % 2 == 0 else "R"}.obj', f'v 0.0 0.0 {float(i):.1f}\\n'.encode('utf-8')) for i in range(314)]
    assoc_json_bytes = b'{"space":{},"source":"fixture","tracts":[]}'
    or_json_bytes = b'{"n":1,"np":1,"space":{},"fibres":[[[0.0,0.0,0.0]]],"source":"fixture"}'
    swm_json_bytes = b'{"n":1,"np":1,"space":{},"source":"fixture","len":[1.0],"lloc":[1.0],"fibres":[[[0.0,0.0,0.0]]]}'

    patched = copy.deepcopy(manifest)
    by_id = {entry['id']: entry for entry in patched['outputs']}
    by_id['region-manifest']['generatorOutput'] = {
        'bytes': len(regions_json_bytes),
        'sha256': hashlib.sha256(regions_json_bytes).hexdigest(),
    }
    by_id['julich-region-catalog']['generatorOutput'] = {
        'bytes': len(julich_json_bytes),
        'sha256': hashlib.sha256(julich_json_bytes).hexdigest(),
    }
    by_id['region-mesh-tree']['generatorOutput'] = {
        'bytes': sum(len(p) for _, p in obj_entries),
        'fileCount': 314,
        'sha256': tree_records_sha256(obj_entries),
    }
    by_id['association-tracts']['generatorOutput'] = {
        'bytes': len(assoc_json_bytes),
        'sha256': hashlib.sha256(assoc_json_bytes).hexdigest(),
    }
    by_id['optic-radiation']['generatorOutput'] = {
        'bytes': len(or_json_bytes),
        'sha256': hashlib.sha256(or_json_bytes).hexdigest(),
    }
    by_id['swm']['generatorOutput'] = {
        'bytes': len(swm_json_bytes),
        'sha256': hashlib.sha256(swm_json_bytes).hexdigest(),
    }

    def fake_build_regions(_mpm, output_root, _catalog, _streams, **_kwargs):
        (output_root / 'regions.json').write_bytes(regions_json_bytes)
        (output_root / 'julich_regions.json').write_bytes(julich_json_bytes)
        for name, payload in obj_entries:
            (output_root / name).write_bytes(payload)
        return {'regions': 157, 'meshes': 314}

    def fake_build_assoc(_archive, output_path, _catalog, **_kwargs):
        output_path.write_bytes(assoc_json_bytes)
        return {'fibres': 0}

    def fake_postprocess_or(_tracked, output_path):
        output_path.write_bytes(or_json_bytes)
        return {'retained': 1}

    def fake_postprocess_swm(_gm, _tracked, output_path):
        output_path.write_bytes(swm_json_bytes)
        return {'sampled': 1}

    tracked_file = root / 'tracked.trk'
    tracked_file.write_bytes(b'tracked-bytes')

    with patch('tools.assets.cli.verify_environment', return_value={}), \
         patch('tools.assets.cli.resolve_inputs', return_value={
             'julich-terminology-xml': inputs_dir / 'xml',
             'julich-hierarchy': inputs_dir / 'hier',
             'julich-mpm': inputs_dir / 'mpm',
             'hcp1065-tract-archive': inputs_dir / 'zip',
             'templateflow-gm': inputs_dir / 'gm',
         }), \
         patch('tools.assets.cli._verify_tracked_identity', return_value='fixture'), \
         patch('tools.assets.regions.build_julich_catalog', return_value=[]), \
         patch('tools.assets.regions.build_complete_regions_from_image', side_effect=fake_build_regions), \
         patch('tools.assets.association.build_association_from_archive', side_effect=fake_build_assoc), \
         patch('tools.assets.optic_radiation.postprocess_or_trackvis', side_effect=fake_postprocess_or), \
         patch('tools.assets.swm.postprocess_swm_trackvis', side_effect=fake_postprocess_swm):

        reg_out = root / 'out_regions'
        reg_out.mkdir()
        res_reg = _run_builder(argparse.Namespace(uv=Path('uv'), asset='regions', inputs=inputs_dir, output=reg_out), patched)
        assert res_reg['status'] == 'ok' and len(res_reg['generated']) == 316

        assoc_out = root / 'out_assoc'
        assoc_out.mkdir()
        res_assoc = _run_builder(argparse.Namespace(uv=Path('uv'), asset='association', inputs=inputs_dir, output=assoc_out), patched)
        assert res_assoc['status'] == 'ok'

        or_out = root / 'out_or'
        or_out.mkdir()
        res_or = _run_postprocess(argparse.Namespace(uv=Path('uv'), asset='optic-radiation', tracked=tracked_file, output=or_out, allow_replay=True), patched)
        assert res_or['status'] == 'ok'

        swm_out = root / 'out_swm'
        swm_out.mkdir()
        res_swm = _run_postprocess(argparse.Namespace(uv=Path('uv'), asset='swm', inputs=inputs_dir, tracked=tracked_file, output=swm_out, allow_replay=True), patched)
        assert res_swm['status'] == 'ok'

        # Verify packed runtime JSON is NOT accepted as generatorOutput
        bad_assoc_out = root / 'out_bad_assoc'
        bad_assoc_out.mkdir()
        with patch('tools.assets.association.build_association_from_archive', side_effect=lambda _a, out, _c, **_k: out.write_bytes(Path('public/data/tracts.json').read_bytes())):
            try:
                _run_builder(argparse.Namespace(uv=Path('uv'), asset='association', inputs=inputs_dir, output=bad_assoc_out), patched)
            except ContractError:
                pass
            else:
                raise AssertionError('accepted packed tracts.json instead of generatorOutput')

print(json.dumps({'ok': True}))
`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { ok: true });
});

test('compare_mapping_artifact keeps validating environment and unchanged inputs across historical-to-packed transition', () => {
  const result = runUvPython(`
import copy, json
from tools import map_tract_regions as m

base = {key: {} for key in m.SCIENTIFIC_PAYLOAD_KEYS}
base.update({
    'environment': {'python': '3.13.1', 'nibabel': '5.3.2'},
    'inputs': {
        'regions': {'path': 'public/data/regions.json', 'sha256': 'a' * 64},
        'tracts': {'path': 'public/data/tracts.json', 'sha256': 'b' * 64},
        'regionMeshes': {'path': 'public/data/regions/*.obj', 'count': 90, 'sha256': 'c' * 64},
    },
})

packed = copy.deepcopy(base)
packed['inputs']['tracts'] = {
    'path': 'public/data/tracts.json',
    'binaryPath': 'public/data/tracts.bin',
    'sha256': 'd' * 64,
}
packed['inputs']['regionMeshes'] = {
    'path': 'public/data/regions_default.glb',
    'count': 90,
    'sha256': 'e' * 64,
}

ok, detail = m.compare_mapping_artifact(base, packed)
assert ok is True, detail
assert detail['provenanceBoundary'] == 'historical-pre-packing-vs-packed-runtime'

bad_regions = copy.deepcopy(packed)
bad_regions['inputs']['regions']['sha256'] = 'f' * 64
assert m.compare_mapping_artifact(base, bad_regions) == (False, {'reason': 'input-drift'})

bad_env = copy.deepcopy(packed)
bad_env['environment'] = {}
assert m.compare_mapping_artifact(base, bad_env) == (False, {'reason': 'environment-drift'})

print(json.dumps({'ok': True}))
`);
  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(JSON.parse(result.stdout), { ok: true });
});
