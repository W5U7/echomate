"""屏幕截图纯本地相似度算法测试。"""

from __future__ import annotations

from io import BytesIO

import pytest
from PIL import Image, PngImagePlugin

from app.screen_observation.domain.image_similarity import (
    COMPARE_HEIGHT,
    COMPARE_WIDTH,
    ImageFeatures,
    changed_pixel_ratio,
    classify_change,
    create_exact_fingerprint,
    dhash_similarity,
    exact_fingerprints_equal,
    extract_image_features,
    fingerprints_compatible,
    parse_fingerprint,
)


HMAC_KEY = b"test-only-screen-observation-fingerprint-key"
HMAC_KEY_ID = "test-k1"


def _encode_png(
    image: Image.Image,
    *,
    compress_level: int,
    comment: str | None = None,
) -> bytes:
    buffer = BytesIO()
    pnginfo = None
    if comment is not None:
        pnginfo = PngImagePlugin.PngInfo()
        pnginfo.add_text("Comment", comment)
    image.save(buffer, format="PNG", compress_level=compress_level, pnginfo=pnginfo)
    return buffer.getvalue()


def _exact_for_features(features: ImageFeatures, *, key_id: str = HMAC_KEY_ID) -> str:
    canonical = features.canonical
    return create_exact_fingerprint(
        canonical.rgb_bytes,
        canonical.width,
        canonical.height,
        hmac_key=HMAC_KEY,
        key_id=key_id,
    )


def test_black_and_white_collide_in_dhash_but_not_in_exact_fingerprint() -> None:
    black = extract_image_features(Image.new("RGB", (80, 45), "black"))
    white = extract_image_features(Image.new("RGB", (80, 45), "white"))

    assert black.dhash_fingerprint == white.dhash_fingerprint
    assert dhash_similarity(black.dhash_fingerprint, white.dhash_fingerprint) == 1.0
    assert _exact_for_features(black) != _exact_for_features(white)
    assert (
        exact_fingerprints_equal(_exact_for_features(black), _exact_for_features(white))
        is False
    )


def test_lossless_encoding_and_metadata_do_not_change_exact_fingerprint() -> None:
    image = Image.new("RGB", (9, 5))
    image.putdata(
        [
            ((index * 17) % 256, (index * 31) % 256, (index * 47) % 256)
            for index in range(image.width * image.height)
        ]
    )
    compact = _encode_png(image, compress_level=9, comment="compact")
    uncompressed = _encode_png(image, compress_level=0, comment="uncompressed")
    assert compact != uncompressed

    compact_features = extract_image_features(compact)
    uncompressed_features = extract_image_features(uncompressed)

    assert compact_features.canonical == uncompressed_features.canonical
    assert _exact_for_features(compact_features) == _exact_for_features(uncompressed_features)
    assert compact_features.dhash_fingerprint == uncompressed_features.dhash_fingerprint
    assert compact_features.thumbnail_rgb == uncompressed_features.thumbnail_rgb


def test_exact_fingerprint_includes_dimensions_in_canonical_message() -> None:
    pixels = bytes((1, 2, 3, 4, 5, 6))

    horizontal = create_exact_fingerprint(
        pixels,
        2,
        1,
        hmac_key=HMAC_KEY,
        key_id=HMAC_KEY_ID,
    )
    vertical = create_exact_fingerprint(
        pixels,
        1,
        2,
        hmac_key=HMAC_KEY,
        key_id=HMAC_KEY_ID,
    )

    assert horizontal != vertical


def test_maximum_key_id_exact_fingerprint_fits_persisted_contract() -> None:
    fingerprint = create_exact_fingerprint(
        b"\x00\x00\x00",
        1,
        1,
        hmac_key=HMAC_KEY,
        key_id="k" * 32,
    )

    assert len(fingerprint) <= 128
    assert parse_fingerprint(fingerprint) is not None


def test_dhash_hex_keeps_all_leading_zeroes() -> None:
    features = extract_image_features(Image.new("RGB", (3, 3), "black"))

    assert features.dhash_fingerprint == f"dhash256-v1:{'0' * 64}"
    parsed = parse_fingerprint(features.dhash_fingerprint)
    assert parsed is not None
    assert parsed.digest_hex == "0" * 64


def test_extract_features_accepts_pillow_image_and_encoded_bytes() -> None:
    image = Image.new("RGB", (7, 4), (12, 34, 56))
    encoded = _encode_png(image, compress_level=6)

    from_image = extract_image_features(image)
    from_bytes = extract_image_features(encoded)

    assert from_image == from_bytes
    assert len(from_image.thumbnail_rgb) == COMPARE_WIDTH * COMPARE_HEIGHT * 3


@pytest.mark.parametrize(
    "invalid",
    (
        None,
        "",
        "rgbhmac256-v1:k1:not-hex",
        f"rgbhmac256-v1:k1:{'0' * 63}",
        f"rgbhmac256-v1:k1:{'A' * 64}",
        f"unknown-v1:k1:{'0' * 64}",
    ),
)
def test_invalid_fingerprints_are_never_equal_or_compatible(invalid: object) -> None:
    valid = create_exact_fingerprint(
        b"\x00\x00\x00",
        1,
        1,
        hmac_key=HMAC_KEY,
        key_id=HMAC_KEY_ID,
    )

    assert parse_fingerprint(invalid) is None
    assert fingerprints_compatible(valid, invalid) is False
    assert exact_fingerprints_equal(valid, invalid) is False
    assert dhash_similarity(valid, invalid) is None


def test_exact_version_and_key_id_mismatches_are_safely_not_equal() -> None:
    valid = create_exact_fingerprint(
        b"\x01\x02\x03",
        1,
        1,
        hmac_key=HMAC_KEY,
        key_id="k1",
    )
    other_version = valid.replace("rgbhmac256-v1:", "rgbhmac256-v2:", 1)
    other_key = valid.replace(":k1:", ":k2:", 1)

    assert parse_fingerprint(other_version) is not None
    assert fingerprints_compatible(valid, other_version) is False
    assert exact_fingerprints_equal(valid, other_version) is False
    assert fingerprints_compatible(valid, other_key) is False
    assert exact_fingerprints_equal(valid, other_key) is False


def test_dhash_similarity_requires_a_supported_compatible_version() -> None:
    all_zeroes = f"dhash256-v1:{'0' * 64}"
    one_bit = f"dhash256-v1:{'0' * 63}1"
    future_version = all_zeroes.replace("-v1:", "-v2:", 1)

    assert fingerprints_compatible(all_zeroes, one_bit) is True
    assert dhash_similarity(all_zeroes, one_bit) == 255 / 256
    assert fingerprints_compatible(all_zeroes, future_version) is False
    assert dhash_similarity(all_zeroes, future_version) is None


def test_rgb_changed_pixel_ratio_uses_each_channel() -> None:
    previous = bytes((0, 0, 0, 100, 100, 100))
    current = bytes((24, 0, 0, 100, 123, 100))

    assert changed_pixel_ratio(previous, current) == 0.5


def test_rgb_changed_pixel_ratio_detects_equal_luminance_color_change() -> None:
    red = Image.new("RGB", (1, 1), (255, 0, 0))
    green = Image.new("RGB", (1, 1), (0, 130, 0))
    assert red.convert("L").getpixel((0, 0)) == green.convert("L").getpixel((0, 0))

    assert changed_pixel_ratio(red.tobytes(), green.tobytes()) == 1.0


@pytest.mark.parametrize(
    ("hash_score", "pixel_ratio", "expected"),
    (
        (0.97, 0.01, "unchanged"),
        (0.96, 0.01, "minor"),
        (0.90, 0.08, "minor"),
        (0.89, 0.00, "candidate_major"),
        (1.00, 0.081, "candidate_major"),
        (None, 0.00, "candidate_major"),
        (1.00, None, "candidate_major"),
    ),
)
def test_classify_change_uses_conservative_dual_metric_thresholds(
    hash_score: float | None,
    pixel_ratio: float | None,
    expected: str,
) -> None:
    assert classify_change(hash_score, pixel_ratio) == expected


@pytest.mark.parametrize(
    ("hash_score", "pixel_ratio"),
    (
        (-0.01, 0.0),
        (1.01, 0.0),
        (float("nan"), 0.0),
        (1.0, float("inf")),
    ),
)
def test_classify_change_rejects_invalid_present_metrics(
    hash_score: float,
    pixel_ratio: float,
) -> None:
    with pytest.raises(ValueError):
        classify_change(hash_score, pixel_ratio)


@pytest.mark.parametrize(
    ("pixels", "width", "height", "key", "key_id"),
    (
        (b"", 0, 1, HMAC_KEY, HMAC_KEY_ID),
        (b"\x00\x00", 1, 1, HMAC_KEY, HMAC_KEY_ID),
        (b"\x00\x00\x00", 1, 1, b"", HMAC_KEY_ID),
        (b"\x00\x00\x00", 1, 1, HMAC_KEY, "bad:key"),
    ),
)
def test_exact_fingerprint_validates_canonical_input(
    pixels: bytes,
    width: int,
    height: int,
    key: bytes,
    key_id: str,
) -> None:
    with pytest.raises(ValueError):
        create_exact_fingerprint(
            pixels,
            width,
            height,
            hmac_key=key,
            key_id=key_id,
        )
