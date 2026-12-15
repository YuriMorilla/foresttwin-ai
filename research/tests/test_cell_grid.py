"""Plantation grid: cells come from the class-9 mask, in UTM 22S metres."""

import numpy as np
import pandas as pd
import pytest
from shapely.geometry import box

from foresttwin_study.cells.grid import (
    build_grid,
    cell_id,
    fractions_from_mask,
    locate,
    lookup,
)

REGION = {'5008305': box(0, 0, 10_000, 10_000), '5007802': box(10_000, 0, 20_000, 10_000)}


def test_cell_id_names_size_and_position():
    assert cell_id(1000, 207, 7590) == 'c1000-207-7590'


def test_locate_floors_metres_into_columns_and_rows():
    cols, rows = locate(np.array([0.0, 999.9, 1000.0, 2500.0]), np.array([0.0, 1.0, 1999.0, 3000.0]), 1000)
    assert cols.tolist() == [0, 0, 1, 2]
    assert rows.tolist() == [0, 0, 1, 3]


def test_grid_keeps_cells_by_plantation_fraction_and_assigns_municipality():
    plantation = box(0, 0, 1500, 1000).union(box(10_000, 0, 10_200, 1000))
    grid = build_grid(plantation, REGION, size_m=1000, min_fraction=0.4)
    assert grid.cell_id.tolist() == ['c1000-0-0', 'c1000-1-0']
    assert grid.fraction.tolist() == pytest.approx([1.0, 0.5])
    assert grid.municipality_code.tolist() == ['5008305', '5008305']
    assert grid.x.tolist() == [500.0, 1500.0]
    assert grid.y.tolist() == [500.0, 500.0]
    # Lon/lat of the centre are derived from UTM 22S, rounded for the browser.
    assert grid.lon.between(-180, 180).all() and grid.lat.between(-90, 90).all()


def test_grid_drops_cells_whose_centre_is_outside_the_study_region():
    plantation = box(-2000, 0, 1000, 1000)
    grid = build_grid(plantation, REGION, size_m=1000, min_fraction=0.1)
    assert grid.cell_id.tolist() == ['c1000-0-0']


def test_grid_size_is_configurable():
    grid = build_grid(box(0, 0, 2000, 2000), REGION, size_m=2000, min_fraction=0.5)
    assert grid.cell_id.tolist() == ['c2000-0-0']
    assert grid.fraction.tolist() == pytest.approx([1.0])


def test_lookup_maps_points_to_grid_rows_or_minus_one():
    grid = pd.DataFrame({'col': [0, 1], 'row': [0, 0]})
    index = lookup(grid, np.array([100.0, 1100.0, 5000.0]), np.array([100.0, 900.0, 100.0]), 1000)
    assert index.tolist() == [0, 1, -1]


def test_fraction_from_mask_counts_valid_pixels_per_cell():
    grid = pd.DataFrame({'col': [0, 1], 'row': [0, 0]})
    mask = np.zeros((4, 8), dtype='uint8')
    mask[:, :4] = 1  # left cell fully covered
    mask[:2, 4:] = 1  # right cell half covered
    # 250 m pixels, origin top-left at (0, 1000); identity projection.
    from rasterio.transform import from_origin

    fractions = fractions_from_mask(mask, from_origin(0, 1000, 250, 250), grid, 1000, project=lambda x, y: (x, y))
    assert fractions.tolist() == pytest.approx([1.0, 0.5])


def test_fraction_from_mask_is_nan_where_the_raster_does_not_reach():
    grid = pd.DataFrame({'col': [0, 5], 'row': [0, 0]})
    from rasterio.transform import from_origin

    fractions = fractions_from_mask(
        np.ones((4, 4), dtype='uint8'), from_origin(0, 1000, 250, 250), grid, 1000, project=lambda x, y: (x, y)
    )
    assert fractions[0] == pytest.approx(1.0)
    assert np.isnan(fractions[1])
