import io
import struct

import numpy as np

from trailsight_pipeline import darkness


def test_a_sky_without_lamps_is_as_dark_as_it_gets() -> None:
    dark, city = darkness.to_magnitude(np.array([0.0, 10.0]))
    assert dark == darkness.NATURAL_SKY
    assert darkness.bortle(float(dark)) == 1
    assert darkness.bortle(float(city)) == 9


def test_storing_keeps_the_classes_of_dark_skies_apart() -> None:
    skies = np.array([22.0, 21.95, 21.8, 21.0, 19.0, 17.5])
    stored = darkness.from_stored(darkness.to_stored(skies))
    assert np.allclose(stored, skies, atol=0.03)
    assert [darkness.bortle(float(sky)) for sky in stored] == [1, 2, 3, 4, 6, 9]


def tiff(picture: np.ndarray, size: int) -> bytes:
    """A small float TIFF in tiles, laid out like the atlas."""
    height, width = picture.shape
    across, down = -(-width // size), -(-height // size)
    padded = np.zeros((down * size, across * size), "<f4")
    padded[:height, :width] = picture
    tiles = [
        padded[y * size : (y + 1) * size, x * size : (x + 1) * size].tobytes()
        for y in range(down)
        for x in range(across)
    ]
    count = 5
    table = 10 + count * 12 + 4
    first = table + 4 * len(tiles)
    offsets = [first + i * len(tiles[0]) for i in range(len(tiles))]
    entries = [
        (256, 3, 1, width),
        (257, 3, 1, height),
        (259, 3, 1, 1),
        (322, 3, 1, size),
        (324, 4, len(tiles), table),
    ]
    head = struct.pack("<2sHIH", b"II", 42, 8, count)
    head += b"".join(struct.pack("<HHII", *entry) for entry in entries) + bytes(4)
    return head + struct.pack(f"<{len(tiles)}I", *offsets) + b"".join(tiles)


def test_reads_a_tiled_picture_row_by_row() -> None:
    picture = np.arange(5 * 6, dtype="<f4").reshape(5, 6)
    rows = np.stack(list(darkness.read_rows(io.BytesIO(tiff(picture, 4)))))
    assert np.array_equal(rows, picture)


def test_averages_blocks_and_counts_missing_values_as_dark() -> None:
    rows = iter(np.array([[1, 3, -9, 2], [1, 3, 0, 2]], np.float32))
    assert np.allclose(np.stack(list(darkness.average(rows, 2))), [[2.0, 1.0]])
