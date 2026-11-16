"""The two jobs Blender does for riders.py: thinning a mesh, and working out how open each point is to the sky.

Blender is used as a Python module (`bpy`), with no window.
"""

from __future__ import annotations

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree


def thin(
    position: np.ndarray,
    faces: np.ndarray,
    corner_uv: np.ndarray,
    weights: np.ndarray,
    triangles_wanted: int,
    keep: np.ndarray | None = None,
    keep_factor: float = 3.0,
    carried: np.ndarray | None = None,
) -> tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray | None]:
    """
    Collapses edges until about `triangles_wanted` triangles are left. `faces` is (F, 3 or 4) into
    `position`, `corner_uv` (F, 3 or 4, 2), `weights` (N, bones). `keep` (N,), 0 to 1, marks points
    worth more than the rest (a face, a hand): they are thinned last.

    `carried` (N, an even number of values, at most 14) is anything else the points know, such as
    where they were before the body was posed: it is thinned along with the rest, riding as extra
    texture coordinates, which is the one kind of data Blender blends correctly as edges collapse.

    Returns position, normal, uv, weights, triangles and what was carried, with corners doubled
    where the texture has a seam.
    """
    mesh = bpy.data.meshes.new("thin")
    mesh.from_pydata(position.tolist(), [], faces.tolist())
    mesh.update()
    layer = mesh.uv_layers.new(name="uv")
    layer.data.foreach_set("uv", corner_uv.reshape(-1).astype(np.float32))
    pairs = 0 if carried is None else carried.shape[1] // 2
    for pair in range(pairs):
        extra = mesh.uv_layers.new(name=f"carried{pair}")
        extra.data.foreach_set("uv", carried[faces.reshape(-1)][:, pair * 2 : pair * 2 + 2].reshape(-1).astype(np.float32))
    obj = bpy.data.objects.new("thin", mesh)
    bpy.context.collection.objects.link(obj)
    for bone in range(weights.shape[1]):
        group = obj.vertex_groups.new(name=f"bone{bone}")
        for index in np.flatnonzero(weights[:, bone] > 0):
            group.add([int(index)], float(weights[index, bone]), "REPLACE")
    now = len(faces) * (faces.shape[1] - 2)
    if triangles_wanted < now:
        modifier = obj.modifiers.new("thin", "DECIMATE")
        modifier.decimate_type = "COLLAPSE"
        modifier.ratio = triangles_wanted / now
        modifier.use_collapse_triangulate = True
        if keep is not None:
            group = obj.vertex_groups.new(name="keep")
            for index in np.flatnonzero(keep > 0):
                group.add([int(index)], float(keep[index]), "REPLACE")
            modifier.vertex_group = "keep"
            modifier.invert_vertex_group = True
            modifier.vertex_group_factor = keep_factor
    triangulate = obj.modifiers.new("triangles", "TRIANGULATE")
    triangulate.quad_method = "SHORTEST_DIAGONAL"
    evaluated = obj.evaluated_get(bpy.context.evaluated_depsgraph_get())
    result = bpy.data.meshes.new_from_object(evaluated)

    count = len(result.vertices)
    out_position = np.zeros(count * 3, dtype=np.float32)
    result.vertices.foreach_get("co", out_position)
    out_position = out_position.reshape(-1, 3).astype(np.float64)
    out_normal = np.zeros(count * 3, dtype=np.float32)
    result.vertices.foreach_get("normal", out_normal)
    out_normal = out_normal.reshape(-1, 3).astype(np.float64)
    out_weights = np.zeros((count, weights.shape[1]))
    for vertex in result.vertices:
        for element in vertex.groups:
            if element.group < weights.shape[1]:
                out_weights[vertex.index, element.group] = element.weight
    loops = np.zeros(len(result.loops), dtype=np.int32)
    result.loops.foreach_get("vertex_index", loops)
    uv = np.zeros(len(result.loops) * 2, dtype=np.float32)
    result.uv_layers[0].data.foreach_get("uv", uv)
    uv = uv.reshape(-1, 2).astype(np.float64)
    out_carried = None
    if pairs:
        layers = []
        for pair in range(pairs):
            values = np.zeros(len(result.loops) * 2, dtype=np.float32)
            result.uv_layers[f"carried{pair}"].data.foreach_get("uv", values)
            layers.append(values.reshape(-1, 2).astype(np.float64))
        out_carried = np.concatenate(layers, axis=1)
    if any(len(polygon.vertices) != 3 for polygon in result.polygons):
        raise RuntimeError("the thinned mesh is not all triangles")
    # One corner for every different (point, place on the texture).
    key = np.concatenate([loops[:, None].astype(np.float64), np.round(uv, 5)], axis=1)
    _, first, inverse = np.unique(key, axis=0, return_index=True, return_inverse=True)
    points = loops[first]
    bpy.data.objects.remove(obj)
    bpy.data.meshes.remove(result)
    bpy.data.meshes.remove(mesh)
    return out_position[points], out_normal[points], uv[first], out_weights[points], inverse.reshape(-1, 3), None if out_carried is None else out_carried[first]


def openness(position: np.ndarray, normal: np.ndarray, triangles: np.ndarray, group: np.ndarray, rays: int = 48, reach_m: float = 0.6, seed: int = 7) -> np.ndarray:
    """
    For every corner, the share of the sky it can see past everything else: 1 in the open, towards
    0 in a fold. Corners are not shaded by their own group when that group is 2, 3 or 4 (the
    wheels and the cranks, which turn), since what is beside them changes as they turn.
    """
    tree = BVHTree.FromPolygons([Vector(p) for p in position.tolist()], triangles.tolist())
    rng = np.random.default_rng(seed)
    directions = rng.normal(size=(rays, 3))
    directions /= np.linalg.norm(directions, axis=1, keepdims=True)
    out = np.ones(len(position))
    turning = np.isin(group, (2, 3, 4))
    # Which group each triangle belongs to, so a turning part can ignore everything but itself.
    triangle_group = group[triangles[:, 0]]
    for index in range(len(position)):
        n = normal[index]
        origin = Vector((position[index] + n * 0.002).tolist())
        seen, weight = 0.0, 0.0
        for direction in directions:
            facing = float(direction @ n)
            if facing <= 0.05:
                continue
            weight += facing
            hit = tree.ray_cast(origin, Vector(direction.tolist()), reach_m)
            if hit[0] is None or turning[index] and triangle_group[hit[2]] != group[index]:
                seen += facing
            else:
                # Something near hides the sky; something further away hides less of it.
                seen += facing * (hit[3] / reach_m) ** 0.6
        out[index] = seen / max(weight, 1e-6)
    return out
