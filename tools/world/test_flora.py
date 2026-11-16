"""Tests for the placement rules in flora.py, on small made-up worlds.

Run with:
  uv run --with numpy --with scipy --with pillow --with pytest pytest tools/world/test_flora.py
"""

from __future__ import annotations

import importlib.util
from pathlib import Path

import numpy as np
from scipy.spatial import cKDTree

spec = importlib.util.spec_from_file_location("flora", Path(__file__).parent / "flora.py")
flora = importlib.util.module_from_spec(spec)
import sys

sys.modules["flora"] = flora
spec.loader.exec_module(flora)

BY_NAME = {species.name: species for species in flora.SPECIES}


def place(count: int = 1, **values: float) -> dict[str, np.ndarray]:
    """Good ground everywhere unless told otherwise: old dusty soil, level, low down, 20 m from a road."""
    base = {"lava": 0.0, "cinder": 0.0, "dust": 0.8, "hollow": 0.3, "slope": 0.02, "height_m": 40.0, "road_m": 20.0, "rock": 0.0}
    base.update(values)
    return {key: np.full(count, value, np.float64) for key, value in base.items()}


class TestGrowth:
    def test_nothing_grows_on_fresh_lava_away_from_the_road(self) -> None:
        for species in flora.SPECIES:
            assert flora.growth(species, place(lava=0.9))[0] == 0
            assert flora.growth(species, place(lava=0.9, road_m=flora.ROADSIDE_M + 1))[0] == 0
            assert flora.growth(species, place(lava=0.0, height_m=20.0))[0] > 0

    def test_grass_and_succulents_take_hold_beside_the_road_even_through_lava(self) -> None:
        # Where the road was built the lava is broken and holds dust and the road's run-off.
        beside = place(lava=0.9, road_m=7.0)
        holding = {species.name for species in flora.SPECIES if flora.growth(species, beside)[0] > 0}
        assert holding == {"grass-tall", "grass-low", "succulent-a", "succulent-b"}
        for name in holding:
            # Thinner than on good ground beside the road, but there.
            ratio = flora.growth(BY_NAME[name], beside)[0] / flora.growth(BY_NAME[name], place(road_m=7.0))[0]
            assert 0.15 < ratio < 0.6, name

    def test_the_roadside_is_the_thickest_strip(self) -> None:
        # What the rider passes within arm's reach is what makes the island look alive.
        for name in ("grass-tall", "grass-low"):
            assert flora.growth(BY_NAME[name], place(road_m=6.5))[0] > 4 * flora.growth(BY_NAME[name], place(road_m=30.0))[0], name
        for name in ("bush-a", "bush-b", "succulent-a", "succulent-b"):
            assert flora.growth(BY_NAME[name], place(road_m=8.0))[0] > 1.8 * flora.growth(BY_NAME[name], place(road_m=30.0))[0], name

    def test_dusty_ground_and_hollows_grow_more(self) -> None:
        bush = BY_NAME["bush-a"]
        assert flora.growth(bush, place(dust=0.9))[0] > 2 * flora.growth(bush, place(dust=0.05, hollow=0.0))[0]
        assert flora.growth(bush, place(hollow=1.0))[0] > flora.growth(bush, place(hollow=0.0))[0]

    def test_loose_cinder_grows_little(self) -> None:
        bush = BY_NAME["bush-a"]
        assert flora.growth(bush, place(cinder=1.0))[0] < 0.4 * flora.growth(bush, place())[0]

    def test_it_thins_with_height_and_is_all_but_gone_at_the_rim(self) -> None:
        for species in flora.SPECIES:
            if species.coast > 0.9:
                continue
            low, mid, rim = (flora.growth(species, place(height_m=h))[0] for h in (40.0, 300.0, 600.0))
            assert low > mid > rim
            assert rim < 0.06 * low
        assert flora.growth(BY_NAME["tree-leafy"], place(height_m=600.0))[0] == 0

    def test_nothing_on_the_road_or_its_shoulder(self) -> None:
        # The asphalt is 3 m to each side of the centreline and the shoulder 1.5 m more.
        for species in flora.SPECIES:
            assert flora.growth(species, place(road_m=4.4))[0] == 0
            assert species.nearest_m >= 4.5

    def test_only_grass_on_the_verge_and_trees_stand_well_back(self) -> None:
        at_verge = [species.name for species in flora.SPECIES if flora.growth(species, place(road_m=5.1))[0] > 0]
        assert at_verge and all(name.startswith("grass") for name in at_verge)
        for name in ("tree-leafy", "tree-quiver"):
            assert flora.growth(BY_NAME[name], place(road_m=10.0))[0] == 0

    def test_iceplant_keeps_to_the_coast(self) -> None:
        iceplant = BY_NAME["iceplant"]
        assert flora.growth(iceplant, place(height_m=25.0))[0] > 0
        assert flora.growth(iceplant, place(height_m=200.0))[0] == 0

    def test_steep_ground_is_bare(self) -> None:
        for species in flora.SPECIES:
            assert flora.growth(species, place(slope=0.6))[0] == 0

    def test_the_lee_of_a_boulder_shelters_succulents(self) -> None:
        succulent = BY_NAME["succulent-a"]
        assert flora.growth(succulent, place(rock=1.0))[0] > 2 * flora.growth(succulent, place(rock=0.0))[0]


class TestDrifts:
    def test_plants_come_in_drifts_with_bare_ground_between(self) -> None:
        rng = np.random.default_rng(1)
        x, z = rng.uniform(0, 3000, 40_000), rng.uniform(0, 3000, 40_000)
        for species in flora.SPECIES:
            thick = flora.drifts(x, z, species, 5)
            bare = float(np.mean(thick == 0))
            assert 0.25 < bare < 0.9, species.name
            assert float(np.mean(thick > 0.9)) > 0.03, species.name

    def test_the_same_place_always_gives_the_same_answer(self) -> None:
        x, z = np.array([12.5, 800.0]), np.array([-40.0, 33.0])
        assert np.array_equal(flora.drifts(x, z, flora.SPECIES[0], 9), flora.drifts(x, z, flora.SPECIES[0], 9))
        assert not np.array_equal(flora.drifts(x, z, flora.SPECIES[0], 9), flora.drifts(x, z, flora.SPECIES[0], 10))


class TestClumps:
    def setup_method(self) -> None:
        road = np.column_stack([np.arange(0, 2000.0), np.zeros(2000)])
        self.road_tree = cKDTree(road)
        self.bounds = (0.0, -700.0, 2000.0, 700.0)

    def test_places_are_tried_in_clumps_of_about_the_size_asked_for(self) -> None:
        grass = BY_NAME["grass-low"]
        tried = flora.candidates(self.road_tree, grass, self.bounds, np.random.default_rng(3))
        _, sizes = np.unique(tried["clump"], return_counts=True)
        assert abs(sizes.mean() - grass.clump) < 0.6
        # Every member lies near its clump's middle.
        away = np.hypot(tried["x"] - tried["middle_x"], tried["z"] - tried["middle_z"])
        assert np.percentile(away, 95) < 3 * grass.spread_m

    def test_no_place_is_tried_outside_the_band_a_kind_grows_in(self) -> None:
        for species in flora.SPECIES:
            tried = flora.candidates(self.road_tree, species, self.bounds, np.random.default_rng(4))
            assert len(tried["x"]) > 0, species.name
            assert tried["road_m"].min() >= species.nearest_m
            assert tried["road_m"].max() <= species.furthest_m

    def test_a_drift_on_the_best_ground_holds_the_density_asked_for(self) -> None:
        for name in ("grass-low", "bush-a", "tree-leafy"):
            species = BY_NAME[name]
            rng = np.random.default_rng(5)
            tried = flora.candidates(self.road_tree, species, self.bounds, rng)
            dice = rng.uniform(0, 1, int(tried["clump"].max()) + 1)
            kept = dice[tried["clump"]] < flora.clump_chance(species)
            band = 2 * (species.furthest_m - species.nearest_m) * 2000
            assert abs(kept.sum() / band / species.per_m2 - 1) < 0.25, name


def bend() -> np.ndarray:
    """A level road that runs 150 m east, turns left through a quarter circle of 40 m radius, and runs 150 m north."""
    straight = np.column_stack([np.arange(0, 150.0), np.zeros(150), np.zeros(150)])
    angle = np.arange(0, 63) / 40.0
    arc = np.column_stack([150 + 40 * np.sin(angle), np.zeros(len(angle)), -40 + 40 * np.cos(angle)])
    north = np.column_stack([np.full(150, 190.0), np.zeros(150), -40 - np.arange(1, 151.0)])
    return np.vstack([straight, arc, north])


class TestSightLines:
    def setup_method(self) -> None:
        points, self.heights = flora.sight_chords(bend(), closed=False)
        self.tree = cKDTree(points)

    def hides(self, x: float, z: float, top_m: float, ground_m: float = 0.0, radius_m: float = 0.4) -> bool:
        one = lambda value: np.array([value], np.float64)  # noqa: E731
        return bool(flora.hides_road(one(x), one(z), one(top_m), one(radius_m), self.tree, self.heights, one(ground_m))[0])

    def test_a_shrub_inside_the_bend_hides_the_road_ahead(self) -> None:
        # 12 m inside the corner: the straight line from the approach to the exit passes over it.
        assert self.hides(170.0, -20.0, top_m=1.5)

    def test_the_same_shrub_outside_the_bend_hides_nothing(self) -> None:
        assert not self.hides(200.0, 12.0, top_m=1.5)

    def test_beside_a_straight_nothing_is_hidden(self) -> None:
        assert not self.hides(60.0, -8.0, top_m=3.0)

    def test_a_low_plant_inside_the_bend_is_under_the_line_of_sight(self) -> None:
        assert not self.hides(170.0, -20.0, top_m=0.4)

    def test_a_plant_in_a_dip_inside_the_bend_stays_below_the_line(self) -> None:
        assert not self.hides(170.0, -20.0, top_m=1.5, ground_m=-4.0)

    def test_where_the_hill_already_hides_the_road_a_plant_changes_nothing(self) -> None:
        assert not self.hides(170.0, -20.0, top_m=1.5, ground_m=3.0)


class TestGround:
    def setup_method(self) -> None:
        # Two triangles making a square that rises 1 m for every 2 m east.
        position = np.array([[0, 0, 0], [2, 1, 0], [0, 0, 2], [2, 1, 2]], np.float32)
        self.ground = flora.Ground(position, np.array([[0, 2, 1], [1, 2, 3]], np.uint32))

    def test_height_is_read_off_the_triangle_under_the_point(self) -> None:
        y, _ = self.ground.at(np.array([0.5, 1.5, 1.0]), np.array([0.5, 1.5, 1.0]))
        assert np.allclose(y, [0.25, 0.75, 0.5])

    def test_the_normal_points_up_and_against_the_slope(self) -> None:
        _, normal = self.ground.at(np.array([0.5]), np.array([0.5]))
        assert np.allclose(normal[0], np.array([-1, 2, 0]) / np.sqrt(5))

    def test_off_the_ground_there_is_no_height(self) -> None:
        y, _ = self.ground.at(np.array([5.0]), np.array([0.5]))
        assert np.isnan(y[0])


class TestPack:
    def test_a_plant_is_twenty_bytes_and_reads_back(self) -> None:
        blob = flora.pack(
            np.array([10.5]),
            np.array([3.25]),
            np.array([-7.0]),
            np.array([4]),
            np.array([np.pi]),
            np.array([1.5]),
            np.array([200]),
            np.array([[0.5, 0.8, -0.25]]),
            np.array([0.6]),
        )
        assert len(blob) == 20
        assert np.allclose(np.frombuffer(blob, "<f4", 3), [10.5, 3.25, -7.0])
        kind, turn, scale, seed = np.frombuffer(blob, np.uint8, 4, 12)
        assert (kind, turn, scale, seed) == (4, 128, 75, 200)
        assert list(np.frombuffer(blob, np.int8, 2, 16)) == [64, -32]
        assert blob[18] == 153


def small_world(with_lava: bool = True) -> "flora.World":
    """A level island 400 m square with one straight road along z = 0. Its eastern half is fresh lava."""
    size = 400.0
    step = 4.0
    axis = np.arange(0, size + step, step)
    gx, gz = np.meshgrid(axis, axis - size / 2)
    position = np.column_stack([gx.ravel(), np.full(gx.size, 10.0), gz.ravel()]).astype(np.float32)
    n = len(axis)
    i = np.arange(n * n).reshape(n, n)
    a, b, c, d = i[:-1, :-1].ravel(), i[:-1, 1:].ravel(), i[1:, :-1].ravel(), i[1:, 1:].ravel()
    triangles = np.vstack([np.column_stack([a, c, b]), np.column_stack([b, c, d])]).astype(np.uint32)
    ground_map = np.zeros((64, 64, 4), np.float32)
    ground_map[..., 2] = 0.9  # dust
    ground_map[..., 3] = 0.01  # 10 m up
    if with_lava:
        ground_map[:, 32:, 0] = 1.0
    light_map = np.zeros((64, 64, 4), np.float32)
    light_map[..., 0:2] = 0.5  # level
    light_map[..., 3] = 0.8
    road = np.column_stack([np.arange(0, size + 1.0), np.full(int(size) + 1, 10.0), np.zeros(int(size) + 1)])
    info = {
        "island": {"minX": 0.0, "minZ": -size / 2, "sizeX": size, "sizeZ": size},
        "routes": [{"spacingM": 1.0, "closed": False}],
        "road": {"halfWidthM": 3.0, "shoulderM": 1.5},
    }
    rocks = np.array([[100.0, 10.0, 20.0, 1.0, 0, 0, 0, 0]], np.float32)
    return flora.World(info, [road], [False], ground_map, light_map, flora.Ground(position, triangles), rocks)


class TestPlacement:
    def setup_method(self) -> None:
        self.world = small_world()
        self.plants = flora.place_plants(self.world)

    def test_the_same_world_gives_the_same_plants(self) -> None:
        again = flora.place_plants(small_world())
        assert flora.pack(**self.plants) == flora.pack(**again)

    def test_there_are_plants_and_none_on_the_road_or_shoulder(self) -> None:
        assert len(self.plants["x"]) > 200
        assert np.abs(self.plants["z"]).min() >= 4.5

    def test_the_lava_half_is_bare_but_for_the_roadside(self) -> None:
        # The map blends over a few metres at the edge of the flow.
        on_lava = self.plants["x"] > 215
        away = np.abs(self.plants["z"]) > flora.ROADSIDE_M
        assert np.sum(on_lava & away) == 0
        assert np.sum(on_lava & ~away) > 20
        assert np.sum(self.plants["x"] < 185) > 200

    def test_plants_stand_on_the_ground(self) -> None:
        assert np.all(self.plants["y"] <= 10.0)
        assert np.all(self.plants["y"] > 9.7)

    def test_nothing_grows_inside_a_boulder(self) -> None:
        gap = np.hypot(self.plants["x"] - 100.0, self.plants["z"] - 20.0)
        assert gap.min() >= 0.8
