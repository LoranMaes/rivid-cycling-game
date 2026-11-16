// The bike fit, as the tool that builds the rider's meshes reads it.
//
// tools/assets/riders.py poses a real body on a real bike. Where the saddle, the bars, the pedals
// and every joint are is decided in riderModelPose.ts, so the tool reads those numbers from
// tools/assets/rider_fit.json, which this file writes:
//
//   RIVID_WRITE_FIT=1 pnpm vitest run riderModelFit
//
// and otherwise checks, so that nobody changes the fit without rebuilding the meshes.

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { LAMP } from "./riderModelGeometry";
import { BIKE, BONE, REST, RIDER } from "./riderModelPose";

// Tests run from client/.
const FILE = resolve(process.cwd(), "../tools/assets/rider_fit.json");

// Adding zero turns -0 into 0, which is what the file holds once it has been through JSON.
const round = (value: number): number => Math.round(value * 1e6) / 1e6 + 0;
const plain = (value: unknown): unknown => {
  if (value instanceof THREE.Vector3) return value.toArray().map(round);
  if (value instanceof THREE.Matrix4) return value.toArray().map(round);
  if (typeof value === "number") return round(value);
  if (typeof value === "function") return undefined;
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value)
        .map(([key, inner]) => [key, plain(inner)] as const)
        .filter(([, inner]) => inner !== undefined),
    );
  }
  return value;
};

/** Everything the tool needs: axes are x right, y up, z back, metres, origin on the road under the bottom bracket. */
export function fit(): unknown {
  return plain({
    version: 1,
    bone: BONE,
    bike: BIKE,
    rider: RIDER,
    lamp: LAMP,
    rest: { joints: REST.joints, bones: REST.bones },
  });
}

describe("the fit the rider's meshes are built for", () => {
  it("is the one the pose solver uses", () => {
    const now = fit();
    if (process.env.RIVID_WRITE_FIT) writeFileSync(FILE, `${JSON.stringify(now, null, 1)}\n`);
    if (!existsSync(FILE)) return;
    expect(JSON.parse(readFileSync(FILE, "utf8")), "the fit changed: write it again and rebuild the riders (see the top of this file)").toEqual(now);
  });
});
