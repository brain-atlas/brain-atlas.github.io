import * as THREE from 'three';
import { sampleChiasmSheathGeometryData } from './anterior-ribbons.js';

function spherePointFromLateralAndZ(radius, x, z) {
  const r2 = radius * radius;
  const clamped = Math.min(r2 - 0.04, x * x + z * z);
  return new THREE.Vector3(x, -Math.sqrt(Math.max(0.04, r2 - clamped)), z);
}

function createHemiretinaCupGeometry(radius, isPositiveX) {
  const phiStart = isPositiveX ? Math.PI / 2 : -Math.PI / 2;
  return new THREE.SphereGeometry(radius, 20, 16, phiStart, Math.PI, Math.PI / 2, Math.PI / 2);
}

/**
 * Unified sculpted sclera + corneal dome profile revolved around the optical +y axis.
 * Smooth C1-like anterior dome transition removes the separate sphere seam ring.
 */
function createUnifiedGlobeGeometry(eyeAnatomy) {
  const rGlobe = eyeAnatomy.radiusMm;
  const limbusAngle = Math.asin(Math.min(0.85, (eyeAnatomy.corneaRadiusMm * 0.96) / rGlobe));
  const limbusR = rGlobe * Math.sin(limbusAngle);
  const limbusY = rGlobe * Math.cos(limbusAngle);
  const cornealApexY = eyeAnatomy.corneaOffsetY + eyeAnatomy.corneaRadiusMm;

  const pts = [];
  // Posterior sclera pole (0, -rGlobe) up to limbus.
  const scleraSteps = 22;
  const startTheta = -Math.PI / 2;
  const endTheta = Math.PI / 2 - limbusAngle;
  for (let i = 0; i <= scleraSteps; i++) {
    const theta = startTheta + (i / scleraSteps) * (endTheta - startTheta);
    pts.push(new THREE.Vector2(Math.max(0, rGlobe * Math.cos(theta)), rGlobe * Math.sin(theta)));
  }

  // Smooth anterior corneal dome rising from the limbus to the corneal apex.
  const domeHeight = Math.max(0.8, cornealApexY - limbusY);
  const corneaSteps = 12;
  for (let i = 1; i <= corneaSteps; i++) {
    const t = i / corneaSteps;
    const angle = t * (Math.PI / 2);
    // Gentle cubic-eased bulge so slope joins the sclera gracefully at the limbus.
    const r = Math.max(0, limbusR * Math.cos(angle));
    const y = limbusY + domeHeight * Math.sin(angle);
    pts.push(new THREE.Vector2(r, y));
  }

  const geo = new THREE.LatheGeometry(pts, 40);
  geo.computeVertexNormals();
  return { geo, limbusR, limbusY };
}

/**
 * Sculpted biconvex Fresnel lens revolved around the optical +y axis with slightly
 * flatter anterior curvature and deeper posterior curvature.
 */
function createBiconvexLensGeometry(eyeAnatomy) {
  const rLens = eyeAnatomy.lensRadiusMm;
  const halfT = rLens * eyeAnatomy.lensScaleY;
  const antDepth = halfT * 0.86;
  const postDepth = halfT * 1.14;

  const pts = [];
  const halfSteps = 10;
  // Posterior apex -> equator -> anterior apex.
  for (let i = 0; i <= halfSteps; i++) {
    const t = i / halfSteps;
    const a = t * (Math.PI / 2);
    pts.push(new THREE.Vector2(Math.max(0, rLens * Math.sin(a)), -postDepth * Math.cos(a)));
  }
  for (let i = 1; i <= halfSteps; i++) {
    const t = i / halfSteps;
    const a = t * (Math.PI / 2);
    pts.push(new THREE.Vector2(Math.max(0, rLens * Math.cos(a)), antDepth * Math.sin(a)));
  }

  const geo = new THREE.LatheGeometry(pts, 32);
  geo.computeVertexNormals();
  return geo;
}

function createRnflArcCurve(eye, isNasal, zTarget, radius) {
  const sideSign = isNasal ? eye.nasalSign : -eye.nasalSign;
  const discX = eye.nasalSign * 2.3;
  const discY = -8.65;
  const lateralMax = Math.sqrt(Math.max(4, radius * radius - zTarget * zTarget - 9));
  const startX = sideSign * Math.min(7.2, lateralMax * 0.92);
  const start = spherePointFromLateralAndZ(radius, startX, zTarget);
  let midX = (start.x + discX) * 0.5;
  let midZ = zTarget * 0.52;
  // Route temporal-side horizontal axons gracefully around the fovea centralis at [0, -8.9, 0].
  if (!isNasal && Math.abs(zTarget) < 0.8) {
    midX = sideSign * 2.2;
    midZ = zTarget >= 0 ? 1.65 : -1.65;
  }
  const mid = spherePointFromLateralAndZ(radius, midX, midZ);
  const end = new THREE.Vector3(discX, discY, 0);
  return new THREE.CatmullRomCurve3([start, mid, end], false, 'centripetal');
}

function createBatchedRnflLineSegments(eye, isNasal, zTargets, radius, segmentsPerArc, colorHex, renderOrder, pathId) {
  const positions = new Float32Array(zTargets.length * segmentsPerArc * 2 * 3);
  let write = 0;
  for (const zTarget of zTargets) {
    const curve = createRnflArcCurve(eye, isNasal, zTarget, radius);
    const pts = curve.getPoints(segmentsPerArc);
    for (let i = 0; i < segmentsPerArc; i++) {
      const a = pts[i];
      const b = pts[i + 1];
      positions[write++] = a.x;
      positions[write++] = a.y;
      positions[write++] = a.z;
      positions[write++] = b.x;
      positions[write++] = b.y;
      positions[write++] = b.z;
    }
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity: 0.58,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const lines = new THREE.LineSegments(geo, mat);
  lines.renderOrder = renderOrder;
  lines.userData = { pickable: false, pathId };
  return lines;
}

function createCurveLineSegments(curve, segments, colorHex, opacity, renderOrder) {
  const pts = curve.getPoints(segments);
  const positions = new Float32Array(segments * 2 * 3);
  let write = 0;
  for (let i = 0; i < segments; i++) {
    const a = pts[i];
    const b = pts[i + 1];
    positions[write++] = a.x;
    positions[write++] = a.y;
    positions[write++] = a.z;
    positions[write++] = b.x;
    positions[write++] = b.y;
    positions[write++] = b.z;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const mat = new THREE.LineBasicMaterial({
    color: colorHex,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const lines = new THREE.LineSegments(geo, mat);
  lines.renderOrder = renderOrder;
  lines.userData = { pickable: false };
  return lines;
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

  const { geo: globeGeo, limbusR, limbusY } = createUnifiedGlobeGeometry(eyeAnatomy);
  const limbusRingGeo = new THREE.TorusGeometry(limbusR, 0.085, 8, 40);
  limbusRingGeo.rotateX(-Math.PI / 2);

  const irisGeo = new THREE.RingGeometry(
    eyeAnatomy.irisInnerRadiusMm,
    eyeAnatomy.irisOuterRadiusMm,
    36,
  );
  irisGeo.rotateX(-Math.PI / 2);
  const pupilBorderGeo = new THREE.TorusGeometry(eyeAnatomy.irisInnerRadiusMm, 0.12, 8, 36);
  pupilBorderGeo.rotateX(-Math.PI / 2);

  const lensGeo = createBiconvexLensGeometry(eyeAnatomy);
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
  const foveaRingGeo = new THREE.TorusGeometry(0.95, 0.14, 8, 28);
  foveaRingGeo.rotateX(-Math.PI / 2);
  const foveaDotGeo = new THREE.SphereGeometry(0.38, 12, 12);
  const opticDiscGeo = new THREE.TorusGeometry(1.25, 0.16, 8, 28);

  const pathColors = {
    L: { nasal: '#ff5d54', temporal: '#b678ea', nasalPathId: 'left-nasal-to-right-lgn', temporalPathId: 'left-temporal-to-left-lgn' },
    R: { nasal: '#b678ea', temporal: '#ff5d54', nasalPathId: 'right-nasal-to-left-lgn', temporalPathId: 'right-temporal-to-right-lgn' },
  };
  const rnflZTargets = [5.0, 2.5, 0, -2.5, -5.0];

  for (const eye of eyeAnatomy.eyes) {
    const eyeGroup = new THREE.Group();
    eyeGroup.position.set(...eye.center);
    eyeGroup.userData = { landmarkId: eye.id };

    const scleraMat = makeRegionMaterial(0xbcd3ec, 0.24);
    scleraMat.userData.inspectionBaseColor = 0xbcd3ec;
    const globeMesh = new THREE.Mesh(globeGeo, scleraMat);
    globeMesh.renderOrder = renderOrder.REGION;
    globeMesh.userData = { landmarkId: eye.id };
    eyeGroup.add(globeMesh);

    const limbusMat = new THREE.MeshBasicMaterial({
      color: 0xdcf6ff,
      transparent: true,
      opacity: 0.42,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const limbusRing = new THREE.Mesh(limbusRingGeo, limbusMat);
    limbusRing.position.set(0, limbusY, 0);
    limbusRing.renderOrder = renderOrder.ANTERIOR;
    limbusRing.userData = { pickable: false };
    eyeGroup.add(limbusRing);

    const irisMat = new THREE.MeshBasicMaterial({
      color: 0x3a6484,
      transparent: true,
      opacity: 0.44,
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
      opacity: 0.65,
      depthWrite: false,
    });
    const pupilMesh = new THREE.Mesh(pupilBorderGeo, pupilMat);
    pupilMesh.position.set(0, eyeAnatomy.irisOffsetY + 0.05, 0);
    pupilMesh.renderOrder = renderOrder.ANTERIOR;
    pupilMesh.userData = { pickable: false };
    eyeGroup.add(pupilMesh);

    const lensMat = makeRegionMaterial(0x9ce8ff, 0.34);
    const lensMesh = new THREE.Mesh(lensGeo, lensMat);
    lensMesh.position.set(0, eyeAnatomy.lensOffsetY, 0);
    lensMesh.renderOrder = renderOrder.ANTERIOR;
    lensMesh.userData = { pickable: false };
    eyeGroup.add(lensMesh);

    const rpeMat = makeRegionMaterial(0x52657d, 0.14);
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
      const cupMat = makeRegionMaterial(colorHex, 0.30);
      const cupMesh = new THREE.Mesh(isPositiveX ? posHemiretinaGeo : negHemiretinaGeo, cupMat);
      cupMesh.renderOrder = renderOrder.REGION;
      cupMesh.userData = { pickable: false, hemiretina: isNasal ? 'nasal' : 'temporal', pathId };
      eyeGroup.add(cupMesh);

      const rnflLines = createBatchedRnflLineSegments(
        eye,
        isNasal,
        rnflZTargets,
        eyeAnatomy.retinaRadiusMm - 0.16,
        20,
        colorHex,
        renderOrder.ANTERIOR,
        pathId,
      );
      eyeGroup.add(rnflLines);

      hemiretinaObjectsByPathId[pathId] ??= [];
      hemiretinaObjectsByPathId[pathId].push(cupMesh, rnflLines);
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

  // Sculpted saddle-shaped translucent optic chiasm sheath flaring along the 4 nerve/tract corners.
  const chiasmData = sampleChiasmSheathGeometryData({
    centerMni: [0, 0, 0],
    radiusX: 5.4,
    radiusY: 4.0,
    radiusZ: 2.6,
    radialSegments: 28,
    tubularSegments: 16,
  });
  const chiasmGeo = new THREE.BufferGeometry();
  chiasmGeo.setAttribute('position', new THREE.BufferAttribute(chiasmData.positions, 3));
  chiasmGeo.setAttribute('normal', new THREE.BufferAttribute(chiasmData.normals, 3));
  chiasmGeo.setIndex(new THREE.BufferAttribute(chiasmData.indices, 1));
  chiasmGeo.computeBoundingSphere();

  const chiasmMat = makeRegionMaterial(0xd6e6f8, 0.28);
  chiasmMat.userData.inspectionBaseColor = 0xd6e6f8;
  const chiasmMesh = new THREE.Mesh(chiasmGeo, chiasmMat);
  chiasmMesh.position.set(...chiasmSphere.p);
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
    const fieldBar = createCurveLineSegments(curve, 16, bar.color, 0.62, renderOrder.ANTERIOR);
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
    const rayLines = createCurveLineSegments(curve, 24, col, 0.56, renderOrder.ANTERIOR);
    opticalRaysGroup.add(rayLines);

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
      objects: [rayLines, points],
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
