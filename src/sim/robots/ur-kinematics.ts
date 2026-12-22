// Universal Robots kinematics (UR10e, UR30) and a 6-axis numeric IK (damped least squares).
// Joint origins follow ROS-Industrial universal_robot (BSD): config/<model>/default_kinematics.yaml.
// Frames are ROS (z up, metres); the scene places the robot base frame through `rootM`.
import * as THREE from 'three';
import { clamp } from '../math';

/** Pose from xyz + roll/pitch/yaw (ROS convention: extrinsic XYZ = intrinsic ZYX). */
export const urM = (x: number, y: number, z: number, r: number, p: number, yw: number) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(r, p, yw, 'ZYX')), new THREE.Vector3(1, 1, 1));

/** base_link → base_link_inertia */
export const UR_BASE = urM(0, 0, 0, 0, 0, Math.PI);
/** wrist_3 → flange → tool0 */
export const UR_TOOL = urM(0, 0, 0, 0, -Math.PI / 2, -Math.PI / 2).multiply(urM(0, 0, 0, Math.PI / 2, 0, Math.PI / 2));

/** Cylinder part of a link, in the link frame: [colour key, axis, radius, from, to, centre-a, centre-b].
 *  centre-a/b are the two coordinates across the axis (x,y for 'z'; y,z for 'x'; x,z for 'y'). */
export type URPart = ['J' | 'L' | 'B' | 'K', 'x' | 'y' | 'z', number, number, number, number, number];
/** Box part of a link, in the link frame: [link 0–6, colour key, size x, y, z, centre x, y, z] (drawn only: the
 *  clearance check uses the cylinder parts and the joint frames). */
export type URBox = [number, URPart[0], number, number, number, number, number, number];

export interface URModel {
  name: string;
  /** Joint origins in the parent link frame. */
  O: THREE.Matrix4[];
  /** Visual parts per link: base, shoulder, upper arm, forearm, wrist 1, wrist 2, wrist 3. */
  parts: URPart[][];
  /** Scene scale (1 = real size in metres). */
  S: number;
  /** Colours by part key, when not the UR ones (J housings, L link tubes, B caps, K rings). */
  colors?: Partial<Record<URPart[0], number>>;
  /** Capsule radius of each segment between joint frames (base → … → tool flange) for the clearance check; the
   *  UR10e ones when absent. */
  radii?: number[];
  /** Start configurations tried when the arm is placed (the first IK solve); the UR elbow-up set when absent. */
  seeds?: number[][];
  /** Extra box-shaped parts (industrial housings). */
  boxes?: URBox[];
  /** Spherical wrist (industrial arms): flange → wrist centre distance. A1 is then set to face the wrist centre before
   *  each solve, as on the real robot, so the arm never reaches over its own back. */
  wristCentre?: number;
  /** Largest horizontal distance from the base axis to the tool flange that these kinematics reach (m): the radius of
   *  the robot's maximum space, before the tool (safety studies; ISO 10218 restricted space without limits). */
  reach?: number;
}

export const UR10E: URModel = {
  name: 'UR10e',
  reach: 1.364,
  S: 1,
  O: [
    urM(0, 0, 0.1807, 0, 0, 0), urM(0, 0, 0, Math.PI / 2, 0, 0), urM(-0.6127, 0, 0, 0, 0, 0),
    urM(-0.57155, 0, 0.17415, 0, 0, 0), urM(0, -0.11985, 0, Math.PI / 2, 0, 0), urM(0, 0.11655, 0, Math.PI / 2, Math.PI, Math.PI),
  ],
  parts: [
    [['J', 'z', 0.095, 0, 0.085, 0, 0], ['K', 'z', 0.075, 0.085, 0.099, 0, 0]], // base
    [['J', 'z', 0.075, -0.082, 0.03, 0, 0], ['J', 'y', 0.075, -0.08, 0.075, 0, 0], ['B', 'z', 0.0764, 0.028, 0.094, 0, 0],
      ['K', 'y', 0.075, -0.0946, -0.08, 0, 0]], // shoulder
    [['J', 'z', 0.075, 0.095, 0.205, 0, 0], ['B', 'z', 0.076, 0.204, 0.269, 0, 0], ['K', 'x', 0.075, -0.093, -0.08, 0, 0.176],
      ['L', 'x', 0.075, -0.539, -0.093, 0, 0.176], ['K', 'x', 0.058, -0.552, -0.539, 0, 0.176],
      ['J', 'z', 0.058, 0.113, 0.186, -0.6115, 0], ['B', 'z', 0.06, 0.185, 0.248, -0.612, 0], ['K', 'z', 0.058, 0.0986, 0.1128, -0.612, 0]], // upper arm
    [['J', 'z', 0.058, -0.019, 0.099, -0.002, 0], ['K', 'x', 0.058, -0.076, -0.063, 0, 0.039],
      ['L', 'x', 0.058, -0.5085, -0.076, 0, 0.039], ['K', 'x', 0.045, -0.5177, -0.5085, 0, 0.039],
      ['J', 'z', 0.049, 0.029, 0.096, -0.5667, 0], ['B', 'z', 0.047, -0.018, 0.029, -0.5706, 0], ['K', 'z', 0.045, 0.096, 0.106, -0.5706, 0]], // forearm
    [['J', 'y', 0.045, -0.0565, 0.0104, 0, 0], ['J', 'z', 0.045, -0.068, 0, 0, 0], ['B', 'y', 0.047, 0.0104, 0.0575, 0, 0],
      ['K', 'y', 0.045, -0.0666, -0.0565, 0, 0]], // wrist 1
    [['J', 'y', 0.045, -0.0099, 0.057, 0, 0], ['J', 'z', 0.045, -0.0534, 0, 0, 0], ['B', 'y', 0.047, -0.057, -0.0099, 0, 0],
      ['K', 'y', 0.045, 0.057, 0.0679, 0, 0]], // wrist 2
    [['L', 'z', 0.045, -0.049, 0, 0, 0], ['K', 'z', 0.032, -0.052, -0.049, 0, 0]], // wrist 3 / tool flange
  ],
};

/** UR30 (30 kg payload): config/ur30/default_kinematics.yaml and physical_parameters.yaml; housings bulkier than the UR10e. */
export const UR30: URModel = {
  name: 'UR30',
  S: 1,
  O: [
    urM(0, 0, 0.2363, 0, 0, 0), urM(0, 0, 0, Math.PI / 2, 0, 0), urM(-0.637, 0, 0, 0, 0, 0),
    urM(-0.5037, 0, 0.201, 0, 0, 0), urM(0, -0.1593, 0, Math.PI / 2, 0, 0), urM(0, 0.1543, 0, Math.PI / 2, Math.PI, Math.PI),
  ],
  parts: [
    [['J', 'z', 0.1225, 0, 0.11, 0, 0], ['K', 'z', 0.098, 0.11, 0.128, 0, 0]], // base (Ø245 mm footprint)
    [['J', 'z', 0.098, -0.108, 0.04, 0, 0], ['J', 'y', 0.098, -0.14, 0.098, 0, 0], ['B', 'z', 0.1, 0.038, 0.122, 0, 0],
      ['K', 'y', 0.098, -0.155, -0.14, 0, 0]], // shoulder
    [['J', 'z', 0.098, 0.155, 0.298, 0, 0], ['B', 'z', 0.1, 0.296, 0.38, 0, 0], ['K', 'x', 0.098, -0.12, -0.104, 0, 0.26],
      ['L', 'x', 0.098, -0.542, -0.12, 0, 0.26], ['K', 'x', 0.075, -0.556, -0.542, 0, 0.26],
      ['J', 'z', 0.075, 0.155, 0.27, -0.637, 0], ['B', 'z', 0.077, 0.268, 0.35, -0.637, 0]], // upper arm
    [['J', 'z', 0.075, -0.02, 0.155, 0, 0], ['K', 'x', 0.075, -0.098, -0.082, 0, 0.043],
      ['L', 'x', 0.075, -0.4387, -0.098, 0, 0.043], ['K', 'x', 0.058, -0.452, -0.4387, 0, 0.043],
      ['J', 'z', 0.062, 0.035, 0.113, -0.5037, 0], ['B', 'z', 0.064, -0.023, 0.035, -0.5037, 0], ['K', 'z', 0.058, 0.113, 0.126, -0.5037, 0]], // forearm
    [['J', 'y', 0.058, -0.073, 0.013, 0, 0], ['J', 'z', 0.058, -0.088, 0, 0, 0], ['B', 'y', 0.06, 0.013, 0.075, 0, 0],
      ['K', 'y', 0.058, -0.087, -0.073, 0, 0]], // wrist 1
    [['J', 'y', 0.058, -0.013, 0.074, 0, 0], ['J', 'z', 0.058, -0.069, 0, 0, 0], ['B', 'y', 0.06, -0.074, -0.013, 0, 0],
      ['K', 'y', 0.058, 0.074, 0.088, 0, 0]], // wrist 2
    [['L', 'z', 0.058, -0.064, 0, 0, 0], ['K', 'z', 0.042, -0.068, -0.064, 0, 0]], // wrist 3 / tool flange
  ],
};

/**
 * UR20 (20 kg payload, 1.75 m reach): config/ur20/default_kinematics.yaml (d1 236.3, a2 862, a3 728.7, d4 201, d5 159.3,
 * d6 154.3 mm). Housings drawn from the UR30 ones (same joint sizes), with the longer tubes.
 */
export const UR20: URModel = {
  name: 'UR20',
  reach: 1.825,
  S: 1,
  radii: [0.125, 0.11, 0.1, 0.085, 0.07, 0.065],
  O: [
    urM(0, 0, 0.2363, 0, 0, 0), urM(0, 0, 0, Math.PI / 2, 0, 0), urM(-0.862, 0, 0, 0, 0, 0),
    urM(-0.7287, 0, 0.201, 0, 0, 0), urM(0, -0.1593, 0, Math.PI / 2, 0, 0), urM(0, 0.1543, 0, Math.PI / 2, Math.PI, Math.PI),
  ],
  parts: [
    [['J', 'z', 0.1225, 0, 0.11, 0, 0], ['K', 'z', 0.098, 0.11, 0.128, 0, 0]], // base
    [['J', 'z', 0.098, -0.108, 0.04, 0, 0], ['J', 'y', 0.098, -0.14, 0.098, 0, 0], ['B', 'z', 0.1, 0.038, 0.122, 0, 0],
      ['K', 'y', 0.098, -0.155, -0.14, 0, 0]], // shoulder
    [['J', 'z', 0.098, 0.155, 0.298, 0, 0], ['B', 'z', 0.1, 0.296, 0.38, 0, 0], ['K', 'x', 0.09, -0.12, -0.104, 0, 0.26],
      ['L', 'x', 0.09, -0.767, -0.12, 0, 0.26], ['K', 'x', 0.075, -0.781, -0.767, 0, 0.26],
      ['J', 'z', 0.075, 0.155, 0.27, -0.862, 0], ['B', 'z', 0.077, 0.268, 0.35, -0.862, 0]], // upper arm
    [['J', 'z', 0.075, -0.02, 0.155, 0, 0], ['K', 'x', 0.07, -0.098, -0.082, 0, 0.043],
      ['L', 'x', 0.07, -0.664, -0.098, 0, 0.043], ['K', 'x', 0.058, -0.677, -0.664, 0, 0.043],
      ['J', 'z', 0.062, 0.035, 0.113, -0.7287, 0], ['B', 'z', 0.064, -0.023, 0.035, -0.7287, 0], ['K', 'z', 0.058, 0.113, 0.126, -0.7287, 0]], // forearm
    [['J', 'y', 0.058, -0.073, 0.013, 0, 0], ['J', 'z', 0.058, -0.088, 0, 0, 0], ['B', 'y', 0.06, 0.013, 0.075, 0, 0],
      ['K', 'y', 0.058, -0.087, -0.073, 0, 0]], // wrist 1
    [['J', 'y', 0.058, -0.013, 0.074, 0, 0], ['J', 'z', 0.058, -0.069, 0, 0, 0], ['B', 'y', 0.06, -0.074, -0.013, 0, 0],
      ['K', 'y', 0.058, 0.074, 0.088, 0, 0]], // wrist 2
    [['L', 'z', 0.058, -0.064, 0, 0, 0], ['K', 'z', 0.042, -0.068, -0.064, 0, 0]], // wrist 3 / tool flange
  ],
};

/**
 * KUKA KR 10 R1440-2 (KR CYBERTECH nano) link lengths, metres, from RoboDK's model of the robot (library file
 * KUKA-KR-10-R1440-2.robot, its DH table): A2 425 mm above the mounting face and 170 mm out from A1, upper arm 610,
 * elbow offset 20, forearm 660 (A3 → wrist centre), wrist centre → flange 100. 170 + 610 + 660 = the 1440 mm reach.
 * Axis limits (same file): A1 ±170°, A2 −185…+65°, A3 −137…+163°, A4 ±185°, A5 ±120°, A6 ±350°.
 * Checked against KUKA's data sheet (0000-355-816 V5.1): the same 610 / 20 / 660 / 100 mm and limits; footprint
 * 333.5 × 307 mm; speeds A1 220, A2 210, A3 270, A4 381, A5 311, A6 472 °/s.
 */
const KR = { base: 0.2, d1: 0.425, a1: 0.17, a2: 0.61, a3: 0.02, d4: 0.66, d6: 0.1 };
/**
 * KUKA KR 10 R1440-2 (industrial, 10 kg, 1.44 m; KR CYBERTECH nano, successor of the KR 10 R1420). The shape follows
 * KUKA's pictures, simplified: black square base, orange turning column with the A2 gearbox and its motor on the side,
 * a flat link arm mounted beside the column, the A3 housing with the wrist motors behind it, the forearm narrowing to
 * the in-line wrist. Same frame chain as the UR arms (each joint turns about its own z), so the same solver drives it;
 * zero pose: link arm up, arm level, tool straight along the arm. The real shapes are KUKA's CAD (not published here).
 */
export const KR10_R1440: URModel = {
  name: 'KUKA KR 10 R1440-2',
  reach: 1.54, // 1440 to the wrist centre (data sheet) + the wrist to the flange
  S: 1,
  colors: { J: 0xd84a00, L: 0xd84a00, B: 0x1e2024, K: 0x111214 }, // KUKA orange (darker than the swatch: the scene's tone mapping lightens it)
  // segments along the joint frames; the link arm runs 11 cm beside its line, the A3 housing is wide
  radii: [0.18, 0.17, 0.18, 0.14, 0.085, 0.06],
  O: [
    urM(0, 0, KR.base, 0, 0, 0), // A1 (vertical), at the top of the fixed base
    urM(KR.a1, 0, KR.d1 - KR.base, Math.PI / 2, 0, 0), // A2 (level); in its frame +y is up, −z is the link-arm side
    urM(0, KR.a2, 0, 0, 0, 0), // A3, parallel to A2
    urM(0, KR.a3, 0, 0, Math.PI / 2, 0), // A4 along the arm
    urM(0, 0, KR.d4, 0, Math.PI / 2, 0), // A5 at the wrist centre, parallel to A3 at A4 = 0
    urM(-KR.d6, 0, 0, 0, -Math.PI / 2, 0), // A6 at the flange, along the arm at A5 = 0
  ],
  parts: [
    [['B', 'z', 0.15, KR.base - 0.02, KR.base, 0, 0]], // base top ring (the base itself is a box)
    [['J', 'z', 0.165, 0, 0.07, 0, 0], ['J', 'y', 0.13, -0.13, 0.05, KR.a1, KR.d1 - KR.base], ['B', 'y', 0.075, -0.26, -0.13, KR.a1, KR.d1 - KR.base],
      ['B', 'z', 0.055, 0.07, 0.24, -0.13, -0.08]], // turntable, A2 gearbox, A2 motor, A1 motor
    [['J', 'z', 0.1, -0.16, -0.06, 0, 0], ['J', 'z', 0.085, -0.16, -0.06, 0, KR.a2]], // link arm ends (the plate is a box)
    [['J', 'z', 0.1, -0.08, 0.1, 0, 0], ['B', 'x', 0.065, -0.28, -0.2, KR.a3, 0]], // A3 joint, wrist motors behind it
    [['J', 'z', 0.07, 0.1, 0.42, 0, 0], ['J', 'z', 0.056, 0.42, 0.6, 0, 0]], // arm, narrowing to the wrist
    [['J', 'z', 0.05, -0.05, 0.05, 0, 0], ['J', 'x', 0.045, -0.075, 0, 0, 0]], // in-line wrist (A5) and its nose
    [['B', 'z', 0.042, -0.025, -0.01, 0, 0], ['K', 'z', 0.0315, -0.01, 0, 0, 0]], // A6 and the tool flange (Ø63)
  ],
  boxes: [
    [0, 'B', 0.3335, 0.307, KR.base - 0.02, 0, 0, (KR.base - 0.02) / 2], // base, 333.5 × 307 mm footprint
    [1, 'J', 0.33, 0.25, 0.17, 0.03, 0, 0.1], // turning column
    [2, 'J', 0.14, KR.a2, 0.08, 0, KR.a2 / 2, -0.11], // link arm plate, beside the column
    [3, 'J', 0.3, 0.16, 0.17, -0.06, KR.a3 + 0.01, 0], // A3 housing
    [4, 'J', 0.024, 0.1, 0.13, 0.064, 0, KR.d4 - 0.01], [4, 'J', 0.024, 0.1, 0.13, -0.064, 0, KR.d4 - 0.01], // wrist fork
  ],
  // A1 four ways × link arm back/forward × wrist bent either way
  seeds: [0, Math.PI / 2, Math.PI, -Math.PI / 2].flatMap(a => [-0.4, 0.4].flatMap(b => [-1.2, 1.2].map(c => [a, b, 0.3, 0, c, 0]))),
  wristCentre: KR.d6,
};

/**
 * KUKA KR 6 R1840-2 (KR CYBERTECH nano, 6 kg, 1.84 m): the long-arm sibling of the KR 10 R1440-2. Link lengths from
 * RoboDK's model of the robot (library file KUKA-KR6-R1840-2.robot, its DH table): the same base as the KR 10 (A2 425 mm
 * above the mounting face, 170 mm out from A1; elbow offset 20, wrist → flange 100), upper arm 810, forearm 860:
 * 170 + 810 + 860 = the 1840 mm reach. Axis limits and footprint as the KR 10 (data sheets of the family). Drawn like the
 * KR 10, with the longer arms.
 */
const KR6L = { base: 0.2, d1: 0.425, a1: 0.17, a2: 0.81, a3: 0.02, d4: 0.86, d6: 0.1 };
export const KR6_R1840: URModel = {
  name: 'KUKA KR 6 R1840-2',
  reach: 1.94, // 1840 to the wrist centre + the wrist to the flange
  S: 1,
  colors: KR10_R1440.colors,
  radii: [0.18, 0.17, 0.18, 0.14, 0.085, 0.06],
  O: [
    urM(0, 0, KR6L.base, 0, 0, 0),
    urM(KR6L.a1, 0, KR6L.d1 - KR6L.base, Math.PI / 2, 0, 0),
    urM(0, KR6L.a2, 0, 0, 0, 0),
    urM(0, KR6L.a3, 0, 0, Math.PI / 2, 0),
    urM(0, 0, KR6L.d4, 0, Math.PI / 2, 0),
    urM(-KR6L.d6, 0, 0, 0, -Math.PI / 2, 0),
  ],
  parts: [
    [['B', 'z', 0.15, KR6L.base - 0.02, KR6L.base, 0, 0]],
    [['J', 'z', 0.165, 0, 0.07, 0, 0], ['J', 'y', 0.13, -0.13, 0.05, KR6L.a1, KR6L.d1 - KR6L.base], ['B', 'y', 0.075, -0.26, -0.13, KR6L.a1, KR6L.d1 - KR6L.base],
      ['B', 'z', 0.055, 0.07, 0.24, -0.13, -0.08]],
    [['J', 'z', 0.1, -0.16, -0.06, 0, 0], ['J', 'z', 0.085, -0.16, -0.06, 0, KR6L.a2]],
    [['J', 'z', 0.1, -0.08, 0.1, 0, 0], ['B', 'x', 0.065, -0.28, -0.2, KR6L.a3, 0]],
    [['J', 'z', 0.07, 0.1, 0.55, 0, 0], ['J', 'z', 0.056, 0.55, 0.8, 0, 0]], // longer forearm, narrowing to the wrist
    [['J', 'z', 0.05, -0.05, 0.05, 0, 0], ['J', 'x', 0.045, -0.075, 0, 0, 0]],
    [['B', 'z', 0.042, -0.025, -0.01, 0, 0], ['K', 'z', 0.0315, -0.01, 0, 0, 0]],
  ],
  boxes: [
    [0, 'B', 0.3335, 0.307, KR6L.base - 0.02, 0, 0, (KR6L.base - 0.02) / 2],
    [1, 'J', 0.33, 0.25, 0.17, 0.03, 0, 0.1],
    [2, 'J', 0.14, KR6L.a2, 0.08, 0, KR6L.a2 / 2, -0.11],
    [3, 'J', 0.3, 0.16, 0.17, -0.06, KR6L.a3 + 0.01, 0],
    [4, 'J', 0.024, 0.1, 0.13, 0.064, 0, KR6L.d4 - 0.01], [4, 'J', 0.024, 0.1, 0.13, -0.064, 0, KR6L.d4 - 0.01],
  ],
  seeds: KR10_R1440.seeds,
  wristCentre: KR6L.d6,
};

/**
 * KUKA KR 20 R3100 (KR IONTEC, 20 kg, 3.1 m): link lengths and axis limits from RoboDK's model of the robot (library file
 * KUKA-KR-20-R3100.robot, its DH table): A2 575 mm above the mounting face and 175 mm out from A1, upper arm 1290, elbow
 * offset 50, forearm 1635 (A3 → wrist centre), wrist centre → flange 153: 175 + 1290 + 1636 = the 3101 mm reach. Limits
 * A1 ±185°, A2 −175…+60°, A3 −120…+170°, A4 ±350°, A5 ±125°, A6 ±350°. The KR 50 R2500 has the same base and upper arm
 * with a 1035 mm forearm. Drawn like the KR 10 (simplified, larger housings); the footprint is an estimate.
 */
const KIL = { base: 0.25, d1: 0.575, a1: 0.175, a2: 1.29, a3: 0.05, d4: 1.635, d6: 0.153 };
export const KR20_R3100: URModel = {
  name: 'KUKA KR 20 R3100',
  reach: 3.25, // 3101 to the wrist centre + the wrist to the flange
  S: 1,
  colors: KR10_R1440.colors,
  radii: [0.3, 0.27, 0.26, 0.2, 0.12, 0.085],
  O: [
    urM(0, 0, KIL.base, 0, 0, 0),
    urM(KIL.a1, 0, KIL.d1 - KIL.base, Math.PI / 2, 0, 0),
    urM(0, KIL.a2, 0, 0, 0, 0),
    urM(0, KIL.a3, 0, 0, Math.PI / 2, 0),
    urM(0, 0, KIL.d4, 0, Math.PI / 2, 0),
    urM(-KIL.d6, 0, 0, 0, -Math.PI / 2, 0),
  ],
  parts: [
    [['B', 'z', 0.27, KIL.base - 0.03, KIL.base, 0, 0]],
    [['J', 'z', 0.29, 0, 0.1, 0, 0], ['J', 'y', 0.2, -0.2, 0.08, KIL.a1, KIL.d1 - KIL.base], ['B', 'y', 0.12, -0.4, -0.2, KIL.a1, KIL.d1 - KIL.base],
      ['B', 'z', 0.09, 0.1, 0.36, -0.2, -0.14]],
    [['J', 'z', 0.16, -0.25, -0.1, 0, 0], ['J', 'z', 0.13, -0.25, -0.1, 0, KIL.a2]],
    [['J', 'z', 0.15, -0.12, 0.15, 0, 0], ['B', 'x', 0.1, -0.42, -0.3, KIL.a3, 0]],
    [['J', 'z', 0.1, 0.15, 0.9, 0, 0], ['J', 'z', 0.08, 0.9, 1.55, 0, 0]],
    [['J', 'z', 0.075, -0.07, 0.07, 0, 0], ['J', 'x', 0.065, -0.11, 0, 0, 0]],
    [['B', 'z', 0.06, -0.035, -0.012, 0, 0], ['K', 'z', 0.05, -0.012, 0, 0, 0]],
  ],
  boxes: [
    [0, 'B', 0.62, 0.62, KIL.base - 0.03, 0, 0, (KIL.base - 0.03) / 2],
    [1, 'J', 0.55, 0.42, 0.26, 0.04, 0, 0.15],
    [2, 'J', 0.22, KIL.a2, 0.12, 0, KIL.a2 / 2, -0.175],
    [3, 'J', 0.46, 0.26, 0.27, -0.09, KIL.a3 + 0.015, 0],
    [4, 'J', 0.035, 0.15, 0.2, 0.095, 0, KIL.d4 - 0.015], [4, 'J', 0.035, 0.15, 0.2, -0.095, 0, KIL.d4 - 0.015],
  ],
  seeds: KR10_R1440.seeds,
  wristCentre: KIL.d6,
};

/**
 * JAKA Zu 50 (50 kg payload, 2.1 m reach): link lengths from JAKA's own URDF (github.com/JAKARobotics/jaka_ros2,
 * jaka_description/urdf/jaka_zu50.urdf): shoulder height 303.5 mm, upper arm 1066 mm, forearm 852 mm, wrist offsets
 * 234.5 / 182 / 165 mm. The same 6-axis layout as the UR arms, written in their frames (joint zeros and signs as in a
 * UR, not JAKA's). The housings are drawn from the UR30 ones scaled to these offsets (Ø290 mm base); the real shapes
 * are JAKA's STL meshes.
 */
export const ZU50: URModel = {
  name: 'JAKA Zu 50',
  S: 1,
  // as JAKA shows it: red joint housings, silver link tubes and caps, grey rings between them
  colors: { J: 0x8a0f17, L: 0xd4d7da, B: 0xe3e5e7, K: 0x9ea3a8 },
  O: [
    urM(0, 0, 0.3035, 0, 0, 0), urM(0, 0, 0, Math.PI / 2, 0, 0), urM(-1.066, 0, 0, 0, 0, 0),
    urM(-0.852, 0, 0.2345, 0, 0, 0), urM(0, -0.182, 0, Math.PI / 2, 0, 0), urM(0, 0.165, 0, Math.PI / 2, Math.PI, Math.PI),
  ],
  parts: [
    [['J', 'z', 0.145, 0, 0.14, 0, 0], ['K', 'z', 0.118, 0.14, 0.163, 0, 0]], // base (Ø290 mm)
    [['J', 'z', 0.118, -0.14, 0.05, 0, 0], ['J', 'y', 0.118, -0.165, 0.115, 0, 0], ['B', 'z', 0.12, 0.048, 0.155, 0, 0],
      ['K', 'y', 0.118, -0.182, -0.165, 0, 0]], // shoulder
    [['J', 'z', 0.118, 0.18, 0.35, 0, 0], ['B', 'z', 0.12, 0.348, 0.445, 0, 0], ['K', 'x', 0.11, -0.14, -0.12, 0, 0.3],
      ['L', 'x', 0.11, -0.96, -0.14, 0, 0.3], ['K', 'x', 0.088, -0.976, -0.96, 0, 0.3],
      ['J', 'z', 0.088, 0.18, 0.32, -1.066, 0], ['B', 'z', 0.09, 0.318, 0.41, -1.066, 0]], // upper arm
    [['J', 'z', 0.088, -0.023, 0.18, 0, 0], ['K', 'x', 0.088, -0.115, -0.096, 0, 0.05],
      ['L', 'x', 0.088, -0.765, -0.115, 0, 0.05], ['K', 'x', 0.07, -0.78, -0.765, 0, 0.05],
      ['J', 'z', 0.07, 0.041, 0.132, -0.852, 0], ['B', 'z', 0.072, -0.027, 0.041, -0.852, 0], ['K', 'z', 0.068, 0.132, 0.147, -0.852, 0]], // forearm
    [['J', 'y', 0.068, -0.083, 0.015, 0, 0], ['J', 'z', 0.068, -0.1, 0, 0, 0], ['B', 'y', 0.07, 0.015, 0.086, 0, 0],
      ['K', 'y', 0.068, -0.1, -0.083, 0, 0]], // wrist 1
    [['J', 'y', 0.068, -0.014, 0.079, 0, 0], ['J', 'z', 0.068, -0.074, 0, 0, 0], ['B', 'y', 0.07, -0.079, -0.014, 0, 0],
      ['K', 'y', 0.068, 0.079, 0.094, 0, 0]], // wrist 2
    [['L', 'z', 0.068, -0.068, 0, 0, 0], ['K', 'z', 0.05, -0.072, -0.068, 0, 0]], // wrist 3 / tool flange
  ],
};

/** Minimal state the solver needs: the model, joint angles and where the base sits in the world. */
export interface URState {
  model: URModel;
  q: number[];
  rootM: THREE.Matrix4;
}

const _m = new THREE.Matrix4(), _rz = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _qi = new THREE.Quaternion();

/** Forward kinematics: world matrix of the frame after joint `upTo` (6 = tool0). The result is a shared temporary. */
export function urFK(ur: URState, q: number[], upTo = 6): THREE.Matrix4 {
  _m.copy(ur.rootM).multiply(UR_BASE);
  for (let i = 0; i < upTo; i++) _m.multiply(ur.model.O[i]).multiply(_rz.makeRotationZ(q[i]));
  if (upTo === 6) _m.multiply(UR_TOOL);
  return _m;
}

/** 6-vector error (position, weighted orientation) between tool0 and the target; returns its norm. */
function urErr(ur: URState, q: number[], tp: THREE.Vector3, tq: THREE.Quaternion, e: number[]) {
  urFK(ur, q).decompose(_p, _q, _s);
  e[0] = tp.x - _p.x; e[1] = tp.y - _p.y; e[2] = tp.z - _p.z;
  _qi.copy(tq).multiply(_q.invert());
  if (_qi.w < 0) { _qi.x = -_qi.x; _qi.y = -_qi.y; _qi.z = -_qi.z; _qi.w = -_qi.w; }
  const W = 2.4;
  e[3] = 2 * _qi.x * W; e[4] = 2 * _qi.y * W; e[5] = 2 * _qi.z * W;
  return Math.hypot(...e);
}

/** Gaussian elimination with partial pivoting (6×6). */
export function solve6(A: number[][], b: number[]): number[] {
  const n = 6, M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = c + 1; r < n; r++) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = M[r][n]; for (let k = r + 1; k < n; k++) s -= M[r][k] * x[k]; x[r] = s / M[r][r]; }
  return x;
}

const e0 = new Array(6), e1 = new Array(6);
/** Damped least squares IK, warm-started from ur.q (updated in place). Returns the final error. */
export function urIK(ur: URState, tp: THREE.Vector3, tq: THREE.Quaternion, iters: number): number {
  const q = ur.q, J = [...Array(6)].map(() => new Array(6)), d = 1e-4, lam2 = 0.04;
  let err = 0;
  for (let it = 0; it < iters; it++) {
    err = urErr(ur, q, tp, tq, e0);
    if (err < 2e-3) break;
    for (let j = 0; j < 6; j++) {
      q[j] += d; urErr(ur, q, tp, tq, e1); q[j] -= d;
      for (let i = 0; i < 6; i++) J[i][j] = (e0[i] - e1[i]) / d;
    }
    const A = [...Array(6)].map((_, i) => [...Array(6)].map((_, k) => { let s = 0; for (let j = 0; j < 6; j++) s += J[i][j] * J[k][j]; return s + (i === k ? lam2 : 0); }));
    const x = solve6(A, e0);
    for (let j = 0; j < 6; j++) { let s = 0; for (let i = 0; i < 6; i++) s += J[i][j] * x[i]; q[j] += clamp(s, -0.25, 0.25); }
  }
  return err;
}
