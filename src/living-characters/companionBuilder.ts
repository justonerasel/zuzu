import * as THREE from 'three';
import { CompanionTextureLibrary } from './textures';
import { CompanionDefinition, CompanionPropGroupId } from './types';

export interface CompanionRig {
  def: CompanionDefinition;
  root: THREE.Group;
  bodyPivot: THREE.Group;
  headPivot: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  leftLeg: THREE.Group;
  rightLeg: THREE.Group;
  leftEyelid: THREE.Mesh;
  rightEyelid: THREE.Mesh;
  scarfTail: THREE.Mesh;
  shadowMesh: THREE.Mesh;
  // Hand-held and world-stage prop groups keyed by activity propGroup
  propGroups: Record<Exclude<CompanionPropGroupId, 'none'>, THREE.Group>;
  // Cricket references
  cricketBat: THREE.Group;
  cricketBall: THREE.Mesh;
  cricketStumps: THREE.Group;
  // Badminton references
  badmintonRacket: THREE.Group;
  shuttlecock: THREE.Group;
  // Fight references
  leftGlove: THREE.Mesh;
  rightGlove: THREE.Mesh;
  headband: THREE.Group;
  // Gardening references
  wateringCan: THREE.Group;
  waterDrops: THREE.Mesh[];
  gardenBed: THREE.Group;
  flowers: THREE.Group[];
  // Tree planting references
  trowel: THREE.Group;
  treeGroup: THREE.Group;
  treeCanopy: THREE.Group;
  // House building references
  mallet: THREE.Group;
  houseGroup: THREE.Group;
  houseWalls: THREE.Group;
  houseRoof: THREE.Group;
  houseDoor: THREE.Mesh;
  houseWindow: THREE.Mesh;
  chimneySmoke: THREE.Mesh[];
  /** Resource lists for strict disposal */
  geometries: THREE.BufferGeometry[];
  materials: THREE.Material[];
}

function trackGeo<T extends THREE.BufferGeometry>(list: THREE.BufferGeometry[], g: T): T {
  list.push(g);
  return g;
}

function trackMat<T extends THREE.Material>(list: THREE.Material[], m: T): T {
  list.push(m);
  return m;
}

/**
 * Builds ONE handcrafted, high-resolution, sharp 3D miniature companion figurine
 * with smooth rounded Lathe/Sphere geometry, 256×256 procedural textures, blinking eyes,
 * scarf tail, satchel, and crisp multi-part props for every activity.
 */
export function buildCompanionRig(
  def: CompanionDefinition,
  texLib: CompanionTextureLibrary
): CompanionRig {
  const geometries: THREE.BufferGeometry[] = [];
  const materials: THREE.Material[] = [];
  const p = def.palette;

  const std = (
    color: number,
    roughness: number,
    metalness = 0,
    opts?: {
      map?: THREE.Texture;
      emissive?: number;
      emissiveIntensity?: number;
      transparent?: boolean;
      opacity?: number;
      side?: THREE.Side;
    }
  ) =>
    trackMat(
      materials,
      new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness,
        map: opts?.map,
        emissive: opts?.emissive !== undefined ? new THREE.Color(opts.emissive) : undefined,
        emissiveIntensity: opts?.emissiveIntensity ?? 0,
        transparent: opts?.transparent ?? false,
        opacity: opts?.opacity ?? 1,
        side: opts?.side ?? THREE.FrontSide
      })
    );

  // Sharp PBR materials with distinct roughness/metalness contrast
  const skinMat = std(p.skin, 0.56, 0.02);
  const faceMat = std(0xffffff, 0.54, 0.02, { map: texLib.createFaceTexture(p.skin) });
  const eyeMat = std(0xffffff, 0.08, 0.08, { map: texLib.createEyeTexture(p.eyes) });
  const hairMat = std(p.hair, 0.62, 0.08);
  const hairHiMat = std(p.hairHighlight, 0.52, 0.1);
  const jacketMat = std(0xffffff, 0.84, 0.03, { map: texLib.createFabricTexture(p.jacket) });
  const trimMat = std(p.jacketTrim, 0.68, 0.08);
  const shirtMat = std(p.shirt, 0.86, 0.02);
  const pantsMat = std(0xffffff, 0.88, 0.02, { map: texLib.createFabricTexture(p.pants) });
  const bootsMat = std(p.boots, 0.24, 0.12);
  const soleMat = std(p.sole, 0.42, 0.04);
  const scarfMat = std(p.scarf, 0.78, 0.02);
  const satchelMat = std(p.satchel, 0.46, 0.14);
  const woodMat = std(0xffffff, 0.68, 0.04, { map: texLib.createWoodTexture(0xdca264) });
  const barkMat = std(0x6b4226, 0.92, 0.0);
  const roofMat = std(0xffffff, 0.7, 0.04, { map: texLib.createRoofTileTexture() });
  const metalMat = std(0xe2e8f0, 0.18, 0.92);
  const copperMat = std(0xd97706, 0.24, 0.86);

  const root = new THREE.Group();

  // Crisp soft radial contact shadow sitting flush on ground (y = 0)
  const shadowMat = trackMat(
    materials,
    new THREE.MeshBasicMaterial({
      map: texLib.createContactShadowTexture(),
      transparent: true,
      opacity: 0.72,
      depthWrite: false
    })
  );
  const shadowMesh = new THREE.Mesh(
    trackGeo(geometries, new THREE.PlaneGeometry(1.15, 0.62)),
    shadowMat
  );
  shadowMesh.rotation.x = -Math.PI / 2;
  shadowMesh.position.y = 0.01;
  root.add(shadowMesh);

  const bodyPivot = new THREE.Group();
  root.add(bodyPivot);

  // Articulated legs + rounded detailed sneakers
  const legGeo = trackGeo(geometries, new THREE.CapsuleGeometry(0.088, 0.22, 8, 16));
  const bootGeo = trackGeo(geometries, new THREE.SphereGeometry(0.118, 16, 12));
  const soleGeo = trackGeo(geometries, new THREE.CylinderGeometry(0.112, 0.118, 0.042, 16));
  const laceGeo = trackGeo(geometries, new THREE.BoxGeometry(0.11, 0.018, 0.05));

  const makeLeg = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.135, 0.43, 0);
    const leg = new THREE.Mesh(legGeo, pantsMat);
    leg.position.y = -0.17;
    pivot.add(leg);

    const boot = new THREE.Mesh(bootGeo, bootsMat);
    boot.scale.set(0.94, 0.72, 1.38);
    boot.position.set(0, -0.35, 0.05);
    pivot.add(boot);

    const sole = new THREE.Mesh(soleGeo, soleMat);
    sole.scale.set(0.94, 1, 1.35);
    sole.position.set(0, -0.4, 0.05);
    pivot.add(sole);

    const lace = new THREE.Mesh(laceGeo, soleMat);
    lace.position.set(0, -0.3, 0.11);
    lace.rotation.x = 0.4;
    pivot.add(lace);

    return pivot;
  };
  const leftLeg = makeLeg(-1);
  const rightLeg = makeLeg(1);
  bodyPivot.add(leftLeg, rightLeg);

  // Sculpted hoodie jacket torso (LatheGeometry silhouette)
  const torsoPts = [
    new THREE.Vector2(0.0, 0.0),
    new THREE.Vector2(0.24, 0.01),
    new THREE.Vector2(0.295, 0.15),
    new THREE.Vector2(0.265, 0.42),
    new THREE.Vector2(0.19, 0.56),
    new THREE.Vector2(0.11, 0.6),
    new THREE.Vector2(0.0, 0.6)
  ];
  const torso = new THREE.Mesh(
    trackGeo(geometries, new THREE.LatheGeometry(torsoPts, 24)),
    jacketMat
  );
  torso.position.y = 0.37;
  bodyPivot.add(torso);

  // Jacket bottom trim + front tee stripe + zipper accent
  const hem = new THREE.Mesh(
    trackGeo(geometries, new THREE.TorusGeometry(0.242, 0.028, 10, 24)),
    trimMat
  );
  hem.rotation.x = Math.PI / 2;
  hem.position.y = 0.41;
  bodyPivot.add(hem);

  const teeFront = new THREE.Mesh(
    trackGeo(geometries, new THREE.BoxGeometry(0.11, 0.42, 0.08)),
    shirtMat
  );
  teeFront.position.set(0, 0.66, 0.22);
  bodyPivot.add(teeFront);

  // Cozy scarf & trailing ribbon tail
  const scarfRing = new THREE.Mesh(
    trackGeo(geometries, new THREE.TorusGeometry(0.175, 0.055, 10, 22)),
    scarfMat
  );
  scarfRing.rotation.x = Math.PI / 2 + 0.06;
  scarfRing.position.y = 0.94;
  bodyPivot.add(scarfRing);

  const scarfTail = new THREE.Mesh(
    trackGeo(geometries, new THREE.BoxGeometry(0.11, 0.32, 0.036)),
    scarfMat
  );
  scarfTail.position.set(0.12, 0.78, -0.22);
  scarfTail.rotation.set(0.25, 0, -0.18);
  bodyPivot.add(scarfTail);

  // Cute crossbody amber satchel on left hip
  const satchel = new THREE.Mesh(
    trackGeo(geometries, new THREE.BoxGeometry(0.22, 0.2, 0.12)),
    satchelMat
  );
  satchel.position.set(-0.27, 0.48, 0.02);
  satchel.rotation.z = 0.12;
  bodyPivot.add(satchel);
  const buckle = new THREE.Mesh(
    trackGeo(geometries, new THREE.BoxGeometry(0.06, 0.045, 0.025)),
    metalMat
  );
  buckle.position.set(-0.27, 0.5, 0.085);
  bodyPivot.add(buckle);

  // Articulated arms with sleeve cuffs & sculpted hands
  const armGeo = trackGeo(geometries, new THREE.CapsuleGeometry(0.072, 0.23, 8, 14));
  const cuffGeo = trackGeo(geometries, new THREE.TorusGeometry(0.072, 0.022, 8, 14));
  const handGeo = trackGeo(geometries, new THREE.SphereGeometry(0.078, 14, 12));

  const makeArm = (side: -1 | 1): THREE.Group => {
    const pivot = new THREE.Group();
    pivot.position.set(side * 0.295, 0.84, 0);
    const sleeve = new THREE.Mesh(armGeo, jacketMat);
    sleeve.position.y = -0.14;
    pivot.add(sleeve);

    const cuff = new THREE.Mesh(cuffGeo, trimMat);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.y = -0.24;
    pivot.add(cuff);

    const hand = new THREE.Mesh(handGeo, skinMat);
    hand.position.y = -0.3;
    pivot.add(hand);

    return pivot;
  };
  const leftArm = makeArm(-1);
  const rightArm = makeArm(1);
  bodyPivot.add(leftArm, rightArm);

  // Cute oversized miniature figurine Head Pivot
  const headPivot = new THREE.Group();
  headPivot.position.y = 1.02;
  bodyPivot.add(headPivot);

  const head = new THREE.Mesh(
    trackGeo(geometries, new THREE.SphereGeometry(0.32, 24, 20)),
    faceMat
  );
  head.scale.set(1.04, 0.96, 0.99);
  head.position.y = 0.28;
  // Rotate SphereGeometry UV center (u=0.5 at -X) by +PI/2 around +Y so it faces +Z
  head.rotation.y = Math.PI / 2;
  headPivot.add(head);

  // Cute tiny nose button
  const nose = new THREE.Mesh(
    trackGeo(geometries, new THREE.SphereGeometry(0.036, 12, 10)),
    skinMat
  );
  nose.scale.set(1.0, 0.85, 0.85);
  nose.position.set(0, 0.24, 0.312);
  headPivot.add(nose);

  // Rounded ears
  const earGeo = trackGeo(geometries, new THREE.SphereGeometry(0.072, 12, 10));
  [-1, 1].forEach((side) => {
    const ear = new THREE.Mesh(earGeo, skinMat);
    ear.position.set(side * 0.32, 0.26, -0.01);
    ear.scale.set(0.75, 1.0, 0.78);
    headPivot.add(ear);
  });

  // High-resolution layered glossy eyes + blinking eyelids
  const eyeGeo = trackGeo(geometries, new THREE.SphereGeometry(0.068, 16, 14));
  const lidGeo = trackGeo(geometries, new THREE.SphereGeometry(0.074, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55));
  const makeEye = (side: -1 | 1): THREE.Mesh => {
    const eye = new THREE.Mesh(eyeGeo, eyeMat);
    eye.scale.set(0.95, 1.08, 0.62);
    eye.position.set(side * 0.115, 0.295, 0.278);
    eye.rotation.y = Math.PI / 2 + side * 0.16;
    headPivot.add(eye);

    const lid = new THREE.Mesh(lidGeo, skinMat);
    lid.scale.set(1.02, 1.08, 0.66);
    lid.position.set(side * 0.115, 0.305, 0.278);
    lid.rotation.x = -Math.PI * 0.5; // open position
    headPivot.add(lid);
    return lid;
  };
  const leftEyelid = makeEye(-1);
  const rightEyelid = makeEye(1);

  // Sculpted layered hair (crown + swept side bangs + expressive tuft!)
  const hairCap = new THREE.Mesh(
    trackGeo(geometries, new THREE.SphereGeometry(0.34, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.58)),
    hairMat
  );
  hairCap.position.set(0, 0.31, -0.02);
  hairCap.rotation.x = -0.25;
  headPivot.add(hairCap);

  const backHair = new THREE.Mesh(
    trackGeo(geometries, new THREE.SphereGeometry(0.325, 18, 14)),
    hairMat
  );
  backHair.scale.set(1.0, 0.82, 0.72);
  backHair.position.set(0, 0.22, -0.14);
  headPivot.add(backHair);

  const bangGeo = trackGeo(geometries, new THREE.ConeGeometry(0.088, 0.21, 10));
  [
    [-0.14, 0.45, 0.23, 0.55, 0.55],
    [0.0, 0.48, 0.26, 0.65, 0.12],
    [0.14, 0.46, 0.22, 0.55, -0.45]
  ].forEach(([bx, by, bz, rx, rz]) => {
    const bang = new THREE.Mesh(bangGeo, hairHiMat);
    bang.position.set(bx, by, bz);
    bang.rotation.set(rx, 0, rz);
    headPivot.add(bang);
  });

  const tuft = new THREE.Mesh(
    trackGeo(geometries, new THREE.ConeGeometry(0.078, 0.2, 10)),
    hairHiMat
  );
  tuft.position.set(0.03, 0.64, 0.04);
  tuft.rotation.set(-0.22, 0, -0.42);
  headPivot.add(tuft);

  // =========================================================================
  // ACTIVITY PROP GROUPS (smoothly scaled in/out by active activity)
  // =========================================================================

  // 1. CRICKET SET (English willow bat + stitched red ball + stumps)
  const cricketGroup = new THREE.Group();
  cricketGroup.visible = false;
  root.add(cricketGroup);

  const cricketBat = new THREE.Group();
  cricketBat.position.set(0.02, -0.3, 0.05);
  const batBlade = new THREE.Mesh(
    trackGeo(geometries, new THREE.BoxGeometry(0.14, 0.56, 0.048)),
    woodMat
  );
  batBlade.position.y = -0.32;
  const batHandle = new THREE.Mesh(
    trackGeo(geometries, new THREE.CylinderGeometry(0.026, 0.028, 0.24, 12)),
    std(0x1e293b, 0.72, 0.05)
  );
  batHandle.position.y = 0.04;
  cricketBat.add(batBlade, batHandle);
  rightArm.add(cricketBat);
  cricketBat.visible = false;

  const cricketBall = new THREE.Mesh(
    trackGeo(geometries, new THREE.SphereGeometry(0.088, 16, 14)),
    std(0xffffff, 0.28, 0.08, { map: texLib.createCricketBallTexture() })
  );
  cricketBall.position.set(0.55, 0.2, 0.55);
  cricketGroup.add(cricketBall);

  const cricketStumps = new THREE.Group();
  cricketStumps.position.set(-0.62, 0, -0.48);
  const stumpGeo = trackGeo(geometries, new THREE.CylinderGeometry(0.022, 0.022, 0.62, 10));
  [-0.08, 0, 0.08].forEach((sx) => {
    const s = new THREE.Mesh(stumpGeo, woodMat);
    s.position.set(sx, 0.31, 0);
    cricketStumps.add(s);
  });
  const bailGeo = trackGeo(geometries, new THREE.CylinderGeometry(0.012, 0.012, 0.09, 8));
  [-0.04, 0.04].forEach((bx) => {
    const b = new THREE.Mesh(bailGeo, woodMat);
    b.rotation.z = Math.PI / 2;
    b.position.set(bx, 0.63, 0);
    cricketStumps.add(b);
  });
  cricketGroup.add(cricketStumps);

  // 2. BADMINTON SET (metallic string racket + feathered shuttlecock)
  const badmintonGroup = new THREE.Group();
  badmintonGroup.visible = false;
  root.add(badmintonGroup);

  const badmintonRacket = new THREE.Group();
  badmintonRacket.position.set(0, -0.3, 0.04);
  const rGrip = new THREE.Mesh(
    trackGeo(geometries, new THREE.CylinderGeometry(0.024, 0.026, 0.2, 10)),
    std(0x0ea5e9, 0.65, 0.05)
  );
  const rShaft = new THREE.Mesh(
    trackGeo(geometries, new THREE.CylinderGeometry(0.011, 0.011, 0.34, 8)),
    metalMat
  );
  rShaft.position.y = 0.25;
  const rFrame = new THREE.Mesh(
    trackGeo(geometries, new THREE.TorusGeometry(0.16, 0.016, 8, 22)),
    std(0xf43f5e, 0.26, 0.55)
  );
  rFrame.scale.set(0.84, 1.15, 1);
  rFrame.position.y = 0.58;
  const rStrings = new THREE.Mesh(
    trackGeo(geometries, new THREE.CircleGeometry(0.15, 20)),
    std(0xffffff, 0.3, 0.05, {
      map: texLib.createRacketStringTexture(),
      transparent: true,
      opacity: 0.92,
      side: THREE.DoubleSide
    })
  );
  rStrings.scale.set(0.84, 1.15, 1);
  rStrings.position.y = 0.58;
  badmintonRacket.add(rGrip, rShaft, rFrame, rStrings);
  rightArm.add(badmintonRacket);
  badmintonRacket.visible = false;

  const shuttlecock = new THREE.Group();
  const cork = new THREE.Mesh(
    trackGeo(geometries, new THREE.SphereGeometry(0.052, 12, 10)),
    std(0xfef3c7, 0.72, 0.0)
  );
  const skirt = new THREE.Mesh(
    trackGeo(geometries, new THREE.ConeGeometry(0.105, 0.17, 14, 1, true)),
    std(0xffffff, 0.5, 0.0, { side: THREE.DoubleSide })
  );
  skirt.position.y = 0.11;
  skirt.rotation.x = Math.PI;
  shuttlecock.add(cork, skirt);
  shuttlecock.position.set(0.38, 1.5, 0.35);
  badmintonGroup.add(shuttlecock);

  // 3. PLAYFUL FIGHT SET (cute padded boxing gloves + sporty headband)
  const fightGroup = new THREE.Group();
  fightGroup.visible = false;
  root.add(fightGroup);

  const gloveMat = std(0xef4444, 0.28, 0.08);
  const gloveGeo = trackGeo(geometries, new THREE.SphereGeometry(0.135, 14, 12));
  const leftGlove = new THREE.Mesh(gloveGeo, gloveMat);
  leftGlove.position.set(0, -0.32, 0.03);
  leftGlove.scale.set(1.0, 0.92, 1.18);
  leftGlove.visible = false;
  leftArm.add(leftGlove);

  const rightGlove = new THREE.Mesh(gloveGeo, gloveMat);
  rightGlove.position.set(0, -0.32, 0.03);
  rightGlove.scale.set(1.0, 0.92, 1.18);
  rightGlove.visible = false;
  rightArm.add(rightGlove);

  const headband = new THREE.Group();
  const band = new THREE.Mesh(
    trackGeo(geometries, new THREE.TorusGeometry(0.33, 0.032, 8, 24)),
    std(0xef4444, 0.65, 0.0)
  );
  band.rotation.x = Math.PI / 2 - 0.12;
  band.position.y = 0.42;
  headband.add(band);
  const knot = new THREE.Mesh(
    trackGeo(geometries, new THREE.BoxGeometry(0.06, 0.19, 0.025)),
    std(0xef4444, 0.65, 0.0)
  );
  knot.position.set(0.04, 0.36, -0.36);
  knot.rotation.set(0.35, 0, 0.28);
  headband.add(knot);
  headPivot.add(headband);
  headband.visible = false;

  // 4. GARDENING SET (copper watering can + droplets + blooming flowers)
  const gardeningGroup = new THREE.Group();
  gardeningGroup.visible = false;
  root.add(gardeningGroup);

  const wateringCan = new THREE.Group();
  wateringCan.position.set(0.04, -0.3, 0.1);
  const canBody = new THREE.Mesh(
    trackGeo(geometries, new THREE.CylinderGeometry(0.11, 0.125, 0.22, 16)),
    copperMat
  );
  const spout = new THREE.Mesh(
    trackGeo(geometries, new THREE.CylinderGeometry(0.024, 0.044, 0.24, 12)),
    copperMat
  );
  spout.position.set(0.14, 0.04, 0);
  spout.rotation.z = -1.02;
  const canHandle = new THREE.Mesh(
    trackGeo(geometries, new THREE.TorusGeometry(0.09, 0.018, 6, 14, Math.PI)),
    copperMat
  );
  canHandle.position.set(-0.09, 0.02, 0);
  canHandle.rotation.z = Math.PI / 2;
  wateringCan.add(canBody, spout, canHandle);
  rightArm.add(wateringCan);
  wateringCan.visible = false;

  const waterDrops: THREE.Mesh[] = [];
  const dropGeo = trackGeo(geometries, new THREE.SphereGeometry(0.032, 10, 8));
  const dropMat = std(0x38bdf8, 0.1, 0.1, { emissive: 0x7dd3fc, emissiveIntensity: 0.45 });
  for (let i = 0; i < 5; i++) {
    const d = new THREE.Mesh(dropGeo, dropMat);
    gardeningGroup.add(d);
    waterDrops.push(d);
  }

  const gardenBed = new THREE.Group();
  gardenBed.position.set(0.68, 0, 0.25);
  const soil = new THREE.Mesh(
    trackGeo(geometries, new THREE.CylinderGeometry(0.46, 0.52, 0.075, 18)),
    barkMat
  );
  soil.scale.set(1.22, 1, 0.78);
  soil.position.y = 0.038;
  gardenBed.add(soil);

  const flowers: THREE.Group[] = [];
  const stemMat = std(0x16a34a, 0.72, 0.0);
  [0xf43f5e, 0xa855f7, 0xfacc15].forEach((col, i) => {
    const fg = new THREE.Group();
    fg.position.set(-0.26 + i * 0.26, 0.075, i === 1 ? 0.1 : -0.06);
    const stem = new THREE.Mesh(
      trackGeo(geometries, new THREE.CylinderGeometry(0.02, 0.026, 0.34, 8)),
      stemMat
    );
    stem.position.y = 0.17;
    const petal = new THREE.Mesh(
      trackGeo(geometries, new THREE.DodecahedronGeometry(0.1, 0)),
      std(col, 0.44, 0.04)
    );
    petal.position.y = 0.36;
    const center = new THREE.Mesh(
      trackGeo(geometries, new THREE.SphereGeometry(0.042, 10, 8)),
      std(0xfef08a, 0.4, 0.0)
    );
    center.position.set(0, 0.37, 0.06);
    fg.add(stem, petal, center);
    gardenBed.add(fg);
    flowers.push(fg);
  });
  gardeningGroup.add(gardenBed);

  // 5. TREE PLANTING SET (mini trowel + sapling → lush 3D tree)
  const treePropGroup = new THREE.Group();
  treePropGroup.visible = false;
  root.add(treePropGroup);

  const trowel = new THREE.Group();
  trowel.position.set(0, -0.3, 0.08);
  const tHandle = new THREE.Mesh(
    trackGeo(geometries, new THREE.CylinderGeometry(0.028, 0.028, 0.16, 10)),
    woodMat
  );
  const tBlade = new THREE.Mesh(
    trackGeo(geometries, new THREE.ConeGeometry(0.075, 0.18, 6)),
    metalMat
  );
  tBlade.scale.set(1, 1, 0.35);
  tBlade.position.y = -0.15;
  tBlade.rotation.x = Math.PI;
  trowel.add(tHandle, tBlade);
  rightArm.add(trowel);
  trowel.visible = false;

  const treeGroup = new THREE.Group();
  treeGroup.position.set(0.75, 0, 0.12);
  const mound = new THREE.Mesh(
    trackGeo(geometries, new THREE.SphereGeometry(0.28, 16, 10)),
    barkMat
  );
  mound.scale.set(1.25, 0.32, 1.0);
  mound.position.y = 0.03;
  treeGroup.add(mound);

  const trunk = new THREE.Mesh(
    trackGeo(geometries, new THREE.CylinderGeometry(0.075, 0.12, 0.65, 14)),
    barkMat
  );
  trunk.position.y = 0.32;
  treeGroup.add(trunk);

  const treeCanopy = new THREE.Group();
  treeCanopy.position.y = 0.68;
  const leafMatA = std(0x16a34a, 0.72, 0.02);
  const leafMatB = std(0x22c55e, 0.66, 0.02);
  const leafMatC = std(0x4ade80, 0.62, 0.02);
  const tier1 = new THREE.Mesh(trackGeo(geometries, new THREE.ConeGeometry(0.42, 0.56, 12)), leafMatA);
  tier1.position.y = 0.14;
  const tier2 = new THREE.Mesh(trackGeo(geometries, new THREE.ConeGeometry(0.32, 0.48, 12)), leafMatB);
  tier2.position.y = 0.42;
  const tier3 = new THREE.Mesh(trackGeo(geometries, new THREE.ConeGeometry(0.22, 0.36, 12)), leafMatC);
  tier3.position.y = 0.66;
  treeCanopy.add(tier1, tier2, tier3);
  treeGroup.add(treeCanopy);
  treePropGroup.add(treeGroup);

  // 6. HOUSE BUILDING SET (wooden mallet + charming cottage house + smoke puffs)
  const housePropGroup = new THREE.Group();
  housePropGroup.visible = false;
  root.add(housePropGroup);

  const mallet = new THREE.Group();
  mallet.position.set(0, -0.29, 0.08);
  const mShaft = new THREE.Mesh(
    trackGeo(geometries, new THREE.CylinderGeometry(0.022, 0.022, 0.28, 10)),
    woodMat
  );
  const mHead = new THREE.Mesh(
    trackGeo(geometries, new THREE.CylinderGeometry(0.068, 0.068, 0.18, 12)),
    std(0x9a3412, 0.5, 0.15)
  );
  mHead.rotation.z = Math.PI / 2;
  mHead.position.y = 0.16;
  mallet.add(mShaft, mHead);
  rightArm.add(mallet);
  mallet.visible = false;

  const houseGroup = new THREE.Group();
  houseGroup.position.set(0.84, 0, -0.05);

  const houseWalls = new THREE.Group();
  const basePad = new THREE.Mesh(
    trackGeo(geometries, new THREE.BoxGeometry(0.92, 0.08, 0.78)),
    std(0x94a3b8, 0.88, 0.04)
  );
  basePad.position.y = 0.04;
  const wallBox = new THREE.Mesh(
    trackGeo(geometries, new THREE.BoxGeometry(0.76, 0.56, 0.64)),
    std(0xfef3c7, 0.82, 0.0)
  );
  wallBox.position.y = 0.36;
  houseWalls.add(basePad, wallBox);

  const houseDoor = new THREE.Mesh(
    trackGeo(geometries, new THREE.BoxGeometry(0.18, 0.32, 0.04)),
    woodMat
  );
  houseDoor.position.set(-0.14, 0.24, 0.33);
  houseWalls.add(houseDoor);

  const houseWindow = new THREE.Mesh(
    trackGeo(geometries, new THREE.BoxGeometry(0.18, 0.18, 0.04)),
    std(0xfef08a, 0.15, 0.1, { emissive: 0xfbbf24, emissiveIntensity: 0.75 })
  );
  houseWindow.position.set(0.18, 0.38, 0.33);
  houseWalls.add(houseWindow);
  houseGroup.add(houseWalls);

  const houseRoof = new THREE.Group();
  houseRoof.position.y = 0.64;
  const roofPrism = new THREE.Mesh(
    trackGeo(geometries, new THREE.ConeGeometry(0.62, 0.44, 4)),
    roofMat
  );
  roofPrism.rotation.y = Math.PI / 4;
  roofPrism.scale.set(1.06, 1, 0.92);
  roofPrism.position.y = 0.22;
  const chimney = new THREE.Mesh(
    trackGeo(geometries, new THREE.BoxGeometry(0.12, 0.28, 0.12)),
    std(0x9a3412, 0.88, 0.02)
  );
  chimney.position.set(0.22, 0.3, -0.06);
  houseRoof.add(roofPrism, chimney);
  houseGroup.add(houseRoof);

  const chimneySmoke: THREE.Mesh[] = [];
  const puffGeo = trackGeo(geometries, new THREE.SphereGeometry(0.065, 10, 8));
  const puffMat = std(0xf8fafc, 0.9, 0.0, { transparent: true, opacity: 0.65 });
  for (let i = 0; i < 3; i++) {
    const puff = new THREE.Mesh(puffGeo, puffMat);
    puff.visible = false;
    houseGroup.add(puff);
    chimneySmoke.push(puff);
  }
  housePropGroup.add(houseGroup);

  return {
    def,
    root,
    bodyPivot,
    headPivot,
    leftArm,
    rightArm,
    leftLeg,
    rightLeg,
    leftEyelid,
    rightEyelid,
    scarfTail,
    shadowMesh,
    propGroups: {
      cricket: cricketGroup,
      badminton: badmintonGroup,
      fight: fightGroup,
      gardening: gardeningGroup,
      tree: treePropGroup,
      house: housePropGroup
    },
    cricketBat,
    cricketBall,
    cricketStumps,
    badmintonRacket,
    shuttlecock,
    leftGlove,
    rightGlove,
    headband,
    wateringCan,
    waterDrops,
    gardenBed,
    flowers,
    trowel,
    treeGroup,
    treeCanopy,
    mallet,
    houseGroup,
    houseWalls,
    houseRoof,
    houseDoor,
    houseWindow,
    chimneySmoke,
    geometries,
    materials
  };
}
