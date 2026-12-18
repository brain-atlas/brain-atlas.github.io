import * as THREE from 'three';

function spherePointFromLateralAndZ(radius, x, z) {
  const r2 = radius * radius;
  const clamped = Math.min(r2 - 0.04, x * x + z * z);
  return new THREE.Vector3(x, -Math.sqrt(Math.max(0.04, r2 - clamped)), z);
}

function createHemiretinaCupGeometry(radius, isPositiveX) {
  const phiStart = isPositiveX ? Math.PI / 2 : -Math.PI / 2;
  return new THREE.SphereGeometry(radius, 20, 16, phiStart, Math.PI, Math.PI / 2, Math.PI / 2);
}

function createRnflArcCurve(eye, isNasal, zTarget, radius) {
  const sideSign = isNasal ? eye.nasalSign : -eye.nasalSign;
  const discX = eye.nasalSign * 2.3;
  const discY = -8.65;
  const start = spherePointFromLateralAndZ(radius, sideSign * 7.2, zTarget);
  let midX = (start.x + discX) * 0.5;
  let midZ = zTarget * 0.48;
  // Route temporal-side horizontal axons slightly around the fovea centralis at [0, -8.9, 0].
  if (!isNasal && Math.abs(zTarget) < 0.5) {
    midX = sideSign * 2.2;
    midZ = 1.65;
  }
  const mid = spherePointFromLateralAndZ(radius, midX, midZ);
  const end = new THREE.Vector3(discX, discY, 0);
  return new THREE.CatmullRomCurve3([start, mid, end], false, 'centripetal');
}

export function buildAnteriorEyeAnatomy({
  anteriorGroup,
  eyeAnatomy,
  opticalRays,
  opticalFieldBars = [],
  chiasmSphere,
  renderOrder,
  makeRegionMaterial,
  spriteTexture,
  createContourDistanceProfile,
  sampleContourDistance,
}) {
  const landmarkMarkersById = {};
  const hemiretinaObjectsByPathId = {};
  const retinaOnlyObjects = [];
  const opticalEntries = [];
  const opticalFlows = [];

  const scleraGeo = new THREE.SphereGeometry(eyeAnatomy.radiusMm, 28, 20);
  const corneaGeo = new THREE.SphereGeometry(
    eyeAnatomy.corneaRadiusMm,
    24,
    14,
    0,
    Math.PI * 2,
    0,
    0.88,
  );
  const irisGeo = new THREE.RingGeometry(
    eyeAnatomy.irisInnerRadiusMm,
    eyeAnatomy.irisOuterRadiusMm,
    32,
  );
  irisGeo.rotateX(-Math.PI / 2);
  const pupilBorderGeo = new THREE.TorusGeometry(eyeAnatomy.irisInnerRadiusMm, 0.16, 8, 32);
  pupilBorderGeo.rotateX(-Math.PI / 2);
  const lensGeo = new THREE.SphereGeometry(eyeAnatomy.lensRadiusMm, 20, 14);
  const rpeBackingGeo = new THREE.SphereGeometry(
    eyeAnatomy.photoreceptorRadiusMm,
    24,
    14,
    0,
    Math.PI * 2,
    Math.PI / 2,
    Math.PI / 2,
  );
  const posHemiretinaGeo = createHemiretinaCupGeometry(eyeAnatomy.retinaRadiusMm, true);
  const negHemiretinaGeo = createHemiretinaCupGeometry(eyeAnatomy.retinaRadiusMm, false);
  const foveaRingGeo = new THREE.TorusGeometry(0.95, 0.18, 8, 24);
  foveaRingGeo.rotateX(-Math.PI / 2);
  const foveaDotGeo = new THREE.SphereGeometry(0.45, 12, 12);
  const opticDiscGeo = new THREE.TorusGeometry(1.25, 0.2, 8, 24);

  const pathColors = {
    L: { nasal: '#ff5d54', temporal: '#b678ea', nasalPathId: 'left-nasal-to-right-lgn', temporalPathId: 'left-temporal-to-left-lgn' },
    R: { nasal: '#b678ea', temporal: '#ff5d54', nasalPathId: 'right-nasal-to-left-lgn', temporalPathId: 'right-temporal-to-right-lgn' },
  };

  for (const eye of eyeAnatomy.eyes) {
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(...eye.center);
    eyeGroup.userData = { landmarkId: eye.id };

    const scleraMat = makeRegionMaterial(0xbcd3ec, 0.22);
    scleraMat.userData.inspectionBaseColor = 0xbcd3ec;
    const scleraMesh = new THREE.Mesh(scleraGeo, scleraMat);
    scleraMesh.renderOrder = renderOrder.REGION;
    scleraMesh.userData = { landmarkId: eye.id };
    eyeGroup.add(scleraMesh);

    const corneaMat = makeRegionMaterial(0xdcf6ff, 0.34);
    corneaMat.userData.inspectionBaseColor = 0xdcf6ff;
    const corneaMesh = new THREE.Mesh(corneaGeo, corneaMat);
    corneaMesh.position.set(0, eyeAnatomy.corneaOffsetY, 0);
    corneaMesh.renderOrder = renderOrder.ANTERIOR;
    corneaMesh.userData = { pickable: false };
    eyeGroup.add(corneaMesh);

    const irisMat = new THREE.MeshBasicMaterial({
      color: 0x3a6484,
      transparent: true,
      opacity: 0.52,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const irisMesh = new THREE.Mesh(irisGeo, irisMat);
    irisMesh.position.set(0, eyeAnatomy.irisOffsetY, 0);
    irisMesh.renderOrder = renderOrder.ANTERIOR;
    irisMesh.userData = { pickable: false };
    eyeGroup.add(irisMesh);

    const pupilMat = new THREE.MeshBasicMaterial({
      color: 0x9ad8ee,
      transparent: true,
      opacity: 0.7,
      depthWrite: false,
    });
    const pupilMesh = new THREE.Mesh(pupilBorderGeo, pupilMat);
    pupilMesh.position.set(0, eyeAnatomy.irisOffsetY + 0.05, 0);
    pupilMesh.renderOrder = renderOrder.ANTERIOR;
    pupilMesh.userData = { pickable: false };
    eyeGroup.add(pupilMesh);

    const lensMat = makeRegionMaterial(0x9ce8ff, 0.36);
    const lensMesh = new THREE.Mesh(lensGeo, lensMat);
    lensMesh.position.set(0, eyeAnatomy.lensOffsetY, 0);
    lensMesh.scale.set(1, eyeAnatomy.lensScaleY, 1);
    lensMesh.renderOrder = renderOrder.ANTERIOR;
    lensMesh.userData = { pickable: false };
    eyeGroup.add(lensMesh);

    const rpeMat = makeRegionMaterial(0x52657d, 0.16);
    const rpeMesh = new THREE.Mesh(rpeBackingGeo, rpeMat);
    rpeMesh.renderOrder = renderOrder.REGION;
    rpeMesh.userData = { pickable: false };
    eyeGroup.add(rpeMesh);
    retinaOnlyObjects.push(rpeMesh);

    const sidePaths = pathColors[eye.side];
    for (const [isNasal, colorHex, pathId] of [
      [true, sidePaths.nasal, sidePaths.nasalPathId],
      [false, sidePaths.temporal, sidePaths.temporalPathId],
    ]) {
      const isPositiveX = isNasal ? eye.nasalSign > 0 : eye.nasalSign < 0;
      const cupMat = makeRegionMaterial(colorHex, 0.34);
      const cupMesh = new THREE.Mesh(isPositiveX ? posHemiretinaGeo : negHemiretinaGeo, cupMat);
      cupMesh.renderOrder = renderOrder.REGION;
      cupMesh.userData = { pickable: false, hemiretina: isNasal ? 'nasal' : 'temporal', pathId };
      eyeGroup.add(cupMesh);

      hemiretinaObjectsByPathId[pathId] ??= [];
      hemiretinaObjectsByPathId[pathId].push(cupMesh);

      for (const zTarget of [3.4, 0, -3.4]) {
        const arcCurve = createRnflArcCurve(eye, isNasal, zTarget, eyeAnatomy.retinaRadiusMm - 0.18);
        const arcMat = new THREE.MeshBasicMaterial({
          color: colorHex,
          transparent: true,
          opacity: 0.36,
          depthWrite: false,
        });
        const arcMesh = new THREE.Mesh(new THREE.TubeGeometry(arcCurve, 18, 0.16, 6, false), arcMat);
        arcMesh.renderOrder = renderOrder.ANTERIOR;
        arcMesh.userData = { pickable: false, pathId };
        eyeGroup.add(arcMesh);
        hemiretinaObjectsByPathId[pathId].push(arcMesh);
      }
    }

    const foveaMat = new THREE.MeshBasicMaterial({
      color: 0xffd166,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const foveaRing = new THREE.Mesh(foveaRingGeo, foveaMat);
    foveaRing.position.set(...eyeAnatomy.foveaOffset);
    foveaRing.renderOrder = renderOrder.ANTERIOR;
    foveaRing.userData = { pickable: false };
    eyeGroup.add(foveaRing);

    const foveaDot = new THREE.Mesh(foveaDotGeo, foveaMat.clone());
    foveaDot.position.set(...eyeAnatomy.foveaOffset);
    foveaDot.renderOrder = renderOrder.ANTERIOR;
    foveaDot.userData = { pickable: false };
    eyeGroup.add(foveaDot);

    const discPos = new THREE.Vector3(
      eye.nasalSign * eyeAnatomy.opticDiscOffsetX,
      eyeAnatomy.opticDiscOffsetY,
      0,
    );
    const discMat = new THREE.MeshBasicMaterial({
      color: 0xedf4fb,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
    });
    const opticDiscRing = new THREE.Mesh(opticDiscGeo, discMat);
    opticDiscRing.position.copy(discPos);
    opticDiscRing.quaternion.setFromUnitVectors(
      new THREE.Vector3(0, 0, 1),
      discPos.clone().negate().normalize(),
    );
    opticDiscRing.renderOrder = renderOrder.ANTERIOR;
    opticDiscRing.userData = { pickable: false };
    eyeGroup.add(opticDiscRing);

    retinaOnlyObjects.push(foveaRing, foveaDot, opticDiscRing);

    anteriorGroup.add(eyeGroup);
    landmarkMarkersById[eye.id] = eyeGroup;
  }

  // Translucent optic chiasm wrapping the crossing midline junction
  const chiasmMat = makeRegionMaterial(0xd6e6f8, 0.34);
  chiasmMat.userData.inspectionBaseColor = 0xd6e6f8;
  const chiasmMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 22, 16), chiasmMat);
  chiasmMesh.position.set(...chiasmSphere.p);
  chiasmMesh.scale.set(5.2, 3.8, 3.0);
  chiasmMesh.renderOrder = renderOrder.REGION;
  chiasmMesh.userData = { landmarkId: chiasmSphere.id };
  anteriorGroup.add(chiasmMesh);
  landmarkMarkersById[chiasmSphere.id] = chiasmMesh;

  // Schematic optical inversion rays (activated via selection.subparts: ['anterior.optics'])
  const opticalRaysGroup = new THREE.Group();
  opticalRaysGroup.name = 'anterior-optical-rays';
  opticalRaysGroup.visible = false;
  anteriorGroup.add(opticalRaysGroup);

  const defaultBars = [
    {
      hemifield: 'left',
      color: '#ff5d54',
      points: [[-52, 122, -34], [-28, 122, -34], [-4, 122, -34]],
    },
    {
      hemifield: 'right',
      color: '#b678ea',
      points: [[4, 122, -34], [28, 122, -34], [52, 122, -34]],
    },
  ];
  for (const bar of (opticalFieldBars.length ? opticalFieldBars : defaultBars)) {
    const curve = new THREE.CatmullRomCurve3(
      bar.points.map((pt) => new THREE.Vector3(...pt)),
    );
    const fieldBar = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 16, 0.45, 8, false),
      new THREE.MeshBasicMaterial({
        color: bar.color,
        transparent: true,
        opacity: 0.32,
        depthWrite: false,
      }),
    );
    fieldBar.renderOrder = renderOrder.ANTERIOR;
    fieldBar.userData = { pickable: false };
    opticalRaysGroup.add(fieldBar);
    opticalEntries.push({
      subparts: [`anterior.${bar.hemifield}-hemifield`],
      objects: [fieldBar],
    });
  }

  const PHOTON_COUNT = 6;
  for (const ray of opticalRays) {
    const col = new THREE.Color(ray.color);
    const curve = new THREE.CatmullRomCurve3(
      ray.points.map((pt) => new THREE.Vector3(...pt)),
      false,
      'centripetal',
    );
    const tube = new THREE.Mesh(
      new THREE.TubeGeometry(curve, 24, 0.2, 6, false),
      new THREE.MeshBasicMaterial({
        color: col,
        transparent: true,
        opacity: 0.46,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      }),
    );
    tube.renderOrder = renderOrder.ANTERIOR;
    tube.userData = { pickable: false };
    opticalRaysGroup.add(tube);

    const pos = new Float32Array(PHOTON_COUNT * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage));
    const points = new THREE.Points(geo, new THREE.PointsMaterial({
      color: col,
      size: 1.05,
      map: spriteTexture,
      transparent: true,
      opacity: 0.85,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      sizeAttenuation: true,
    }));
    points.renderOrder = renderOrder.ACTIVITY_POINTS;
    points.userData = { pickable: false };
    opticalRaysGroup.add(points);

    const profile = createContourDistanceProfile(curve.getSpacedPoints(48));
    opticalFlows.push({ profile, geo, pos, points, count: PHOTON_COUNT });
    opticalEntries.push({
      subparts: [
        `anterior.${ray.pathId}`,
        ray.crossing ? 'anterior.crossing' : 'anterior.uncrossed',
        `anterior.${ray.hemifield}-hemifield`,
      ],
      objects: [tube, points],
    });
  }

  function updateOpticalFlow(distanceMm) {
    for (const flow of opticalFlows) {
      for (let i = 0; i < flow.count; i++) {
        const d = (i / flow.count) * flow.profile.lengthMm + distanceMm;
        sampleContourDistance(flow.profile, d, { wrap: true, target: flow.pos, offset: i * 3 });
      }
      flow.geo.attributes.position.needsUpdate = true;
    }
  }

  function restoreContextTexturesAndBuffers() {
    for (const flow of opticalFlows) flow.geo.attributes.position.needsUpdate = true;
  }

  return {
    landmarkMarkersById,
    hemiretinaObjectsByPathId,
    retinaOnlyObjects,
    opticalRaysGroup,
    opticalEntries,
    updateOpticalFlow,
    restoreContextTexturesAndBuffers,
  };
}
