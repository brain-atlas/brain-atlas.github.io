"""Stdlib binary fibre buffer codecs and GLB v2 node inspection.

Matches ``src/fibre-binary.js`` for little-endian ``Int16``/``Uint16`` RAS+ mm
buffers and ``test/binary-assets.test.js`` for indexed GLB v2 containers.
"""

from __future__ import annotations

import hashlib
import json
import math
import stat
import struct
from pathlib import Path
from typing import Any

GLB_MAGIC = b"glTF"
GLB_CHUNK_JSON = 0x4E4F534A
GLB_CHUNK_BIN = 0x004E4942
GLTF_UNSIGNED_SHORT = 5123

BytesLike = bytes | bytearray | memoryview


def _require_non_negative_int(value: Any, label: str) -> int:
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ValueError(f"{label} must be a non-negative integer")
    return value


def _require_positive_finite(value: Any, label: str) -> float:
    if (
        isinstance(value, bool)
        or not isinstance(value, (int, float))
        or not math.isfinite(value)
        or value <= 0
    ):
        raise ValueError(f"{label} must be a positive finite number")
    return float(value)


def _decimals_for_scale(scale: float) -> int:
    if scale == 0.1:
        return 1
    if scale == 0.01:
        return 2
    if scale == 0.001:
        return 3
    raise ValueError(f"unsupported quantization scale: {scale}")


def _require_buffer(buffer: BytesLike, expected_bytes: int, label: str) -> memoryview:
    try:
        view = memoryview(buffer).cast("B")
    except TypeError as error:
        raise ValueError(f"{label} binary payload must be a bytes-like object") from error
    if view.nbytes != expected_bytes:
        raise ValueError(
            f"{label} binary byte length {view.nbytes} !== expected {expected_bytes}"
        )
    return view


def _read_scaled(
    view: memoryview,
    byte_offset: int,
    count: int,
    fmt_char: str,
    scale: float,
) -> list[int | float]:
    if count == 0:
        return []
    decimals = _decimals_for_scale(scale)
    factor = 10**decimals
    raw_values = struct.unpack_from(f"<{count}{fmt_char}", view, byte_offset)
    return [
        raw // factor if raw % factor == 0 else round(raw / factor, decimals)
        for raw in raw_values
    ]


def decode_or_fibres(manifest: dict[str, Any], buffer: BytesLike) -> dict[str, Any]:
    if not isinstance(manifest, dict) or manifest.get("format") != "int16-ras-mm":
        raise ValueError("unsupported OR binary format")
    n = _require_non_negative_int(manifest.get("n"), "or_fibres.n")
    np_count = _require_non_negative_int(manifest.get("np"), "or_fibres.np")
    scale = _require_positive_finite(manifest.get("scale"), "or_fibres.scale")
    total_scalars = n * np_count * 3
    view = _require_buffer(buffer, total_scalars * 2, "or_fibres")
    return {
        "n": n,
        "np": np_count,
        "scale": scale,
        "coords": _read_scaled(view, 0, total_scalars, "h", scale),
    }


def decode_tracts_fibres(manifest: dict[str, Any], buffer: BytesLike) -> dict[str, Any]:
    if not isinstance(manifest, dict) or manifest.get("format") != "int16-ras-mm":
        raise ValueError("unsupported tracts binary format")
    scale = _require_positive_finite(manifest.get("scale"), "tracts.scale")
    tracts = manifest.get("tracts")
    if not isinstance(tracts, list):
        raise ValueError("tracts manifest requires a tracts array")

    total_points = 0
    spans: list[tuple[int, int, str]] = []
    for index, tract in enumerate(tracts):
        label = f"tracts[{index}]"
        if not isinstance(tract, dict):
            raise ValueError(f"{label} must be an object")
        np_count = _require_non_negative_int(tract.get("np"), f"{label}.np")
        counts = tract.get("counts") if isinstance(tract.get("counts"), dict) else {}
        offsets = tract.get("offsets") if isinstance(tract.get("offsets"), dict) else {}
        l_count = _require_non_negative_int(counts.get("L"), f"{label}.counts.L")
        r_count = _require_non_negative_int(counts.get("R"), f"{label}.counts.R")
        l_offset = _require_non_negative_int(offsets.get("L"), f"{label}.offsets.L")
        r_offset = _require_non_negative_int(offsets.get("R"), f"{label}.offsets.R")
        l_points = l_count * np_count
        r_points = r_count * np_count
        total_points += l_points + r_points
        if l_points > 0:
            spans.append((l_offset, l_offset + l_points, f"{label}.L"))
        if r_points > 0:
            spans.append((r_offset, r_offset + r_points, f"{label}.R"))

    spans.sort(key=lambda item: (item[0], item[1]))
    for index, (start, end, label) in enumerate(spans):
        if end > total_points:
            raise ValueError(f"{label} offset range exceeds tracts binary buffer")
        if index > 0 and start < spans[index - 1][1]:
            raise ValueError(f"{label} offset overlaps {spans[index - 1][2]}")

    view = _require_buffer(buffer, total_points * 3 * 2, "tracts")
    decoded_tracts: list[dict[str, Any]] = []
    for tract in tracts:
        np_count = tract["np"]
        l_count = tract["counts"]["L"]
        r_count = tract["counts"]["R"]
        l_offset = tract["offsets"]["L"]
        r_offset = tract["offsets"]["R"]
        decoded_tracts.append({
            **tract,
            "L": {
                "count": l_count,
                "np": np_count,
                "coords": _read_scaled(view, l_offset * 3 * 2, l_count * np_count * 3, "h", scale),
            },
            "R": {
                "count": r_count,
                "np": np_count,
                "coords": _read_scaled(view, r_offset * 3 * 2, r_count * np_count * 3, "h", scale),
            },
        })
    return {"scale": scale, "tracts": decoded_tracts}


def decode_swm_fibres(manifest: dict[str, Any], buffer: BytesLike) -> dict[str, Any]:
    if not isinstance(manifest, dict) or manifest.get("format") != "int16-ras-mm":
        raise ValueError("unsupported SWM binary format")
    n = _require_non_negative_int(manifest.get("n"), "swm_fibres.n")
    np_count = _require_non_negative_int(manifest.get("np"), "swm_fibres.np")
    scale = _require_positive_finite(manifest.get("scale"), "swm_fibres.scale")
    raw_metric_scale = manifest.get("metricScale")
    metric_scale = _require_positive_finite(
        scale if raw_metric_scale is None else raw_metric_scale,
        "swm_fibres.metricScale",
    )
    coord_scalars = n * np_count * 3
    coord_bytes = coord_scalars * 2
    len_bytes = n * 2
    expected_bytes = coord_bytes + len_bytes * 2
    view = _require_buffer(buffer, expected_bytes, "swm_fibres")
    return {
        "n": n,
        "np": np_count,
        "scale": scale,
        "metricScale": metric_scale,
        "coords": _read_scaled(view, 0, coord_scalars, "h", scale),
        "len": _read_scaled(view, coord_bytes, n, "H", metric_scale),
        "lloc": _read_scaled(view, coord_bytes + len_bytes, n, "H", metric_scale),
    }


def _flat_coords_to_nested(
    coords: list[int | float],
    count: int,
    np_count: int,
) -> list[list[list[int | float]]]:
    fibres: list[list[list[int | float]]] = []
    stride = np_count * 3
    for fibre_index in range(count):
        base = fibre_index * stride
        fibres.append([
            [coords[offset], coords[offset + 1], coords[offset + 2]]
            for offset in range(base, base + stride, 3)
        ])
    return fibres


def reconstruct_or_payload(manifest: dict[str, Any], buffer: BytesLike) -> dict[str, Any]:
    decoded = decode_or_fibres(manifest, buffer)
    return {
        "n": decoded["n"],
        "np": decoded["np"],
        "fibres": _flat_coords_to_nested(decoded["coords"], decoded["n"], decoded["np"]),
    }


def reconstruct_tracts_array(manifest: dict[str, Any], buffer: BytesLike) -> list[dict[str, Any]]:
    decoded = decode_tracts_fibres(manifest, buffer)
    return [
        {
            "id": tract["id"],
            "name": tract["name"],
            "stream": tract["stream"],
            "color": tract["color"],
            "np": tract["np"],
            "L": _flat_coords_to_nested(tract["L"]["coords"], tract["L"]["count"], tract["np"]),
            "R": _flat_coords_to_nested(tract["R"]["coords"], tract["R"]["count"], tract["np"]),
        }
        for tract in decoded["tracts"]
    ]


def reconstruct_swm_payload(manifest: dict[str, Any], buffer: BytesLike) -> dict[str, Any]:
    decoded = decode_swm_fibres(manifest, buffer)
    return {
        "n": decoded["n"],
        "np": decoded["np"],
        "len": decoded["len"],
        "lloc": decoded["lloc"],
        "fibres": _flat_coords_to_nested(decoded["coords"], decoded["n"], decoded["np"]),
    }


def geometry_sha256(payload: Any) -> str:
    encoded = json.dumps(
        payload,
        separators=(",", ":"),
        ensure_ascii=False,
        allow_nan=False,
    ).encode("utf-8")
    return hashlib.sha256(encoded).hexdigest()


def _require_regular_file(path: Path, label: str) -> Path:
    try:
        mode = path.lstat().st_mode
    except FileNotFoundError as error:
        raise ValueError(f"{label} is missing: {path}") from error
    if not stat.S_ISREG(mode) or path.is_symlink():
        raise ValueError(f"{label} is not a regular nonsymlink file: {path}")
    return path


def _resolve_manifest(
    repo: Path,
    manifest_or_path: dict[str, Any] | Path | str | None,
    default_relative: str,
) -> dict[str, Any]:
    if manifest_or_path is None:
        path = _require_regular_file(Path(repo) / default_relative, default_relative)
        data = json.loads(path.read_text(encoding="utf-8"))
    elif isinstance(manifest_or_path, dict):
        data = manifest_or_path
    else:
        path = _require_regular_file(Path(manifest_or_path), str(manifest_or_path))
        data = json.loads(path.read_text(encoding="utf-8"))
    if not isinstance(data, dict):
        raise ValueError(f"fibre manifest must be a JSON object: {default_relative}")
    return data


def _read_companion_binary(repo: Path, manifest: dict[str, Any], label: str) -> bytes:
    binary_rel = manifest.get("binary")
    if not isinstance(binary_rel, str) or not binary_rel:
        raise ValueError(f"{label} packed manifest requires a binary path")
    rel_path = Path(binary_rel)
    if rel_path.is_absolute() or ".." in rel_path.parts:
        raise ValueError(f"{label} binary path is unsafe: {binary_rel}")
    binary_path = _require_regular_file(Path(repo) / "public" / rel_path, f"{label} binary")
    return binary_path.read_bytes()


def load_or_fibres(
    repo: Path,
    manifest_or_path: dict[str, Any] | Path | str | None = None,
) -> dict[str, Any]:
    manifest = _resolve_manifest(repo, manifest_or_path, "public/data/or_fibres.json")
    if manifest.get("format") == "int16-ras-mm":
        buffer = _read_companion_binary(repo, manifest, "or_fibres")
        payload = reconstruct_or_payload(manifest, buffer)
        return {**manifest, "fibres": payload["fibres"]}
    if "format" in manifest:
        raise ValueError(f"unsupported OR format: {manifest['format']}")
    return dict(manifest)


def load_tracts(
    repo: Path,
    manifest_or_path: dict[str, Any] | Path | str | None = None,
) -> dict[str, Any]:
    manifest = _resolve_manifest(repo, manifest_or_path, "public/data/tracts.json")
    if manifest.get("format") == "int16-ras-mm":
        buffer = _read_companion_binary(repo, manifest, "tracts")
        tracts = reconstruct_tracts_array(manifest, buffer)
        return {**manifest, "tracts": tracts}
    if "format" in manifest:
        raise ValueError(f"unsupported tracts format: {manifest['format']}")
    return dict(manifest)


def load_swm(
    repo: Path,
    manifest_or_path: dict[str, Any] | Path | str | None = None,
) -> dict[str, Any]:
    manifest = _resolve_manifest(repo, manifest_or_path, "public/data/swm_fibres.json")
    if manifest.get("format") == "int16-ras-mm":
        buffer = _read_companion_binary(repo, manifest, "swm_fibres")
        payload = reconstruct_swm_payload(manifest, buffer)
        return {
            **manifest,
            "len": payload["len"],
            "lloc": payload["lloc"],
            "fibres": payload["fibres"],
        }
    if "format" in manifest:
        raise ValueError(f"unsupported SWM format: {manifest['format']}")
    return dict(manifest)


def inspect_glb_nodes(path: Path) -> dict[str, Any]:
    glb_path = _require_regular_file(Path(path), "GLB container")
    data = glb_path.read_bytes()
    if len(data) < 20:
        raise ValueError(f"{glb_path}: truncated GLB")
    magic, version, byte_length = struct.unpack_from("<4sII", data, 0)
    if magic != GLB_MAGIC:
        raise ValueError(f"{glb_path}: invalid glTF magic")
    if version != 2:
        raise ValueError(f"{glb_path}: expected glTF version 2")
    if byte_length != len(data):
        raise ValueError(f"{glb_path}: header length mismatch")
    json_len, json_type = struct.unpack_from("<II", data, 12)
    if json_type != GLB_CHUNK_JSON:
        raise ValueError(f"{glb_path}: missing JSON chunk")
    bin_offset = 20 + json_len
    if bin_offset + 8 > len(data):
        raise ValueError(f"{glb_path}: truncated BIN chunk header")
    bin_len, bin_type = struct.unpack_from("<II", data, bin_offset)
    if bin_type != GLB_CHUNK_BIN:
        raise ValueError(f"{glb_path}: missing BIN chunk")
    if bin_offset + 8 + bin_len > len(data):
        raise ValueError(f"{glb_path}: truncated BIN chunk payload")

    gltf = json.loads(data[20:bin_offset].decode("utf-8"))
    if not isinstance(gltf, dict):
        raise ValueError(f"{glb_path}: glTF JSON chunk must be an object")
    meshes = gltf.get("meshes")
    accessors = gltf.get("accessors")
    raw_nodes = gltf.get("nodes")
    if not isinstance(meshes, list) or not isinstance(accessors, list) or not isinstance(raw_nodes, list):
        raise ValueError(f"{glb_path}: glTF JSON missing nodes/meshes/accessors")

    nodes: dict[str, int] = {}
    for node in raw_nodes:
        if not isinstance(node, dict) or "mesh" not in node:
            continue
        name = node.get("name")
        if not isinstance(name, str) or not name:
            raise ValueError(f"{glb_path}: mesh node missing name")
        if name in nodes:
            raise ValueError(f"{glb_path}: duplicate mesh node name {name}")
        mesh = meshes[node["mesh"]]
        primitive = mesh["primitives"][0]
        pos_accessor = accessors[primitive["attributes"]["POSITION"]]
        idx_accessor = accessors[primitive["indices"]]
        if idx_accessor.get("componentType") != GLTF_UNSIGNED_SHORT:
            raise ValueError(f"{glb_path}: expected uint16 indices for {name}")
        nodes[name] = _require_non_negative_int(pos_accessor.get("count"), f"{name}.POSITION.count")

    return {"nodes": nodes, "version": version, "byteLength": byte_length}
