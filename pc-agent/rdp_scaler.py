#!/usr/bin/env python3
"""
NovaNAS RDP Guacamole Framebuffer Downscaler & Lossy WebP Compressor.
Reads JSON-encoded Guacamole instructions from stdin (from pc_rdp_bridge.js),
composites layer 0 onto an in-memory Pillow framebuffer, downscales dirty
regions cleanly on integer pixel boundaries, encodes as low-bitrate WebP,
and emits JSON-encoded Guacamole instructions to stdout.
"""

import base64
import io
import json
import math
import sys
import time
from PIL import Image, ImageDraw


def parse_guac(inst: str):
    """Parse a single Guacamole protocol instruction string into (opcode, [args])."""
    parts = []
    i = 0
    n = len(inst)
    while i < n:
        dot = inst.find(".", i)
        if dot < 0:
            break
        length = int(inst[i:dot])
        start = dot + 1
        end = start + length
        parts.append(inst[start:end])
        i = end
        if i < n and inst[i] in (",", ";"):
            sep = inst[i]
            i += 1
            if sep == ";":
                break
    if not parts:
        return None, []
    return parts[0], parts[1:]


def format_guac(parts) -> str:
    return ",".join(f"{len(s)}.{s}" for s in (str(p) for p in parts)) + ";"


def emit(inst: str):
    sys.stdout.write(json.dumps(inst) + "\n")


def main():
    scale = float(sys.argv[1]) if len(sys.argv) > 1 else 0.5
    webp_q = int(sys.argv[2]) if len(sys.argv) > 2 else 45
    min_interval = float(sys.argv[3]) if len(sys.argv) > 3 else 0.045

    layers = {}       # layer_id (str) -> PIL.Image
    streams = {}      # stream_id (str) -> {layer, mask, x, y, chunks}
    pending_rect = {} # layer_id (str) -> (x, y, w, h)

    src_w, src_h = 0, 0
    out_w, out_h = 0, 0
    dirty = None      # [x0, y0, x1, y1]
    last_emit = 0.0
    last_sync_ts = None
    stream_seq = 0

    def mark_dirty(x0, y0, x1, y1):
        nonlocal dirty
        if src_w <= 0 or src_h <= 0:
            return
        x0 = max(0, min(src_w, int(x0)))
        y0 = max(0, min(src_h, int(y0)))
        x1 = max(0, min(src_w, int(x1)))
        y1 = max(0, min(src_h, int(y1)))
        if x1 <= x0 or y1 <= y0:
            return
        if dirty is None:
            dirty = [x0, y0, x1, y1]
        else:
            if x0 < dirty[0]: dirty[0] = x0
            if y0 < dirty[1]: dirty[1] = y0
            if x1 > dirty[2]: dirty[2] = x1
            if y1 > dirty[3]: dirty[3] = y1

    def flush_dirty(force=False):
        nonlocal dirty, last_emit, stream_seq
        if dirty is None or "0" not in layers or src_w <= 0 or src_h <= 0:
            return False
        now = time.monotonic()
        if not force and (now - last_emit) < min_interval:
            return False

        dx0, dy0, dx1, dy1 = dirty
        ox0 = max(0, int(math.floor(dx0 * scale)))
        oy0 = max(0, int(math.floor(dy0 * scale)))
        ox1 = min(out_w, int(math.ceil(dx1 * scale)))
        oy1 = min(out_h, int(math.ceil(dy1 * scale)))
        rw = ox1 - ox0
        rh = oy1 - oy0
        if rw <= 0 or rh <= 0:
            dirty = None
            return False

        sx0 = max(0, int(math.floor(ox0 / scale)))
        sy0 = max(0, int(math.floor(oy0 / scale)))
        sx1 = min(src_w, int(math.ceil(ox1 / scale)))
        sy1 = min(src_h, int(math.ceil(oy1 / scale)))
        if sx1 <= sx0 or sy1 <= sy0:
            dirty = None
            return False

        try:
            crop = layers["0"].crop((sx0, sy0, sx1, sy1))
            if crop.size != (rw, rh):
                crop = crop.resize((rw, rh), Image.Resampling.BILINEAR)
            buf = io.BytesIO()
            crop.save(buf, "WEBP", quality=webp_q, method=0)
            b64 = base64.b64encode(buf.getvalue()).decode("ascii")
        except Exception:
            dirty = None
            return False

        stream_seq = (stream_seq + 1) % 900
        sid = str(9000 + stream_seq)
        # MUST use mask 14 (GUAC_COMP_OVER / source-over), NOT 12 (copy),
        # because HTML5 Canvas "copy" erases everything outside the dirty rect!
        emit(format_guac(["img", sid, "14", "0", "image/webp", str(ox0), str(oy0)]))
        chunk_sz = 6144
        for off in range(0, len(b64), chunk_sz):
            emit(format_guac(["blob", sid, b64[off:off + chunk_sz]]))
        emit(format_guac(["end", sid]))

        dirty = None
        last_emit = now
        return True

    for raw_line in sys.stdin:
        raw_line = raw_line.strip()
        if not raw_line:
            continue
        try:
            msg = json.loads(raw_line)
        except Exception:
            continue

        # Control command from Node (e.g. forced flush after congestion/throttle clears)
        if isinstance(msg, dict):
            if msg.get("cmd") == "flush":
                if last_sync_ts is not None and flush_dirty(force=True):
                    # Re-emit guacd's exact last_sync_ts: flushes browser Display
                    # WITHOUT echoing a bogus sync timestamp back to guacd!
                    emit(format_guac(["sync", last_sync_ts]))
                    sys.stdout.flush()
            continue

        # Tuple [inst, congested_bool] or plain inst string
        congested = False
        if isinstance(msg, list):
            inst = msg[0]
            congested = bool(msg[1]) if len(msg) > 1 else False
        else:
            inst = msg

        op, args = parse_guac(inst)
        if op is None:
            continue

        if op == "size" and len(args) >= 3:
            layer, w, h = args[0], int(args[1]), int(args[2])
            if w > 0 and h > 0:
                mode = "RGB" if layer == "0" else "RGBA"
                bg = (0, 0, 0) if layer == "0" else (0, 0, 0, 0)
                old = layers.get(layer)
                new_im = Image.new(mode, (w, h), bg)
                if old is not None:
                    new_im.paste(old, (0, 0))
                layers[layer] = new_im
            if layer == "0":
                src_w, src_h = w, h
                out_w = max(1, int(round(w * scale)))
                out_h = max(1, int(round(h * scale)))
                dirty = None
                emit(format_guac(["size", "0", str(out_w), str(out_h)]))
                sys.stdout.flush()
            else:
                emit(inst)
                sys.stdout.flush()
            continue

        if op == "dispose" and len(args) >= 1:
            layers.pop(args[0], None)
            pending_rect.pop(args[0], None)
            emit(inst)
            sys.stdout.flush()
            continue

        if op == "img" and len(args) >= 6:
            sid, mask, layer, mime, x, y = args[0], int(args[1]), args[2], args[3], int(args[4]), int(args[5])
            streams[sid] = {"layer": layer, "mask": mask, "x": x, "y": y, "chunks": []}
            if layer != "0":
                emit(inst)
                sys.stdout.flush()
            continue

        if op == "blob" and len(args) >= 2:
            sid = args[0]
            st = streams.get(sid)
            if st is not None:
                try:
                    st["chunks"].append(base64.b64decode(args[1]))
                except Exception:
                    pass
                if st["layer"] != "0":
                    emit(inst)
                    sys.stdout.flush()
            else:
                emit(inst)
                sys.stdout.flush()
            continue

        if op == "end" and len(args) >= 1:
            sid = args[0]
            st = streams.pop(sid, None)
            if st is not None:
                layer = st["layer"]
                dst = layers.get(layer)
                if dst is not None and st["chunks"]:
                    try:
                        tile = Image.open(io.BytesIO(b"".join(st["chunks"])))
                        if layer == "0":
                            if tile.mode == "RGBA" and st["mask"] == 14:
                                dst.paste(tile, (st["x"], st["y"]), tile)
                            else:
                                dst.paste(tile.convert("RGB"), (st["x"], st["y"]))
                            mark_dirty(st["x"], st["y"], st["x"] + tile.width, st["y"] + tile.height)
                        else:
                            if tile.mode != "RGBA":
                                tile = tile.convert("RGBA")
                            if st["mask"] == 14:
                                dst.alpha_composite(tile, (st["x"], st["y"]))
                            else:
                                dst.paste(tile, (st["x"], st["y"]))
                    except Exception:
                        pass
                if layer != "0":
                    emit(inst)
                    sys.stdout.flush()
            else:
                emit(inst)
                sys.stdout.flush()
            continue

        if op == "copy" and len(args) >= 9:
            src_l, sx, sy, w, h, mask, dst_l, dx, dy = (
                args[0], int(args[1]), int(args[2]), int(args[3]), int(args[4]),
                int(args[5]), args[6], int(args[7]), int(args[8]),
            )
            src_im = layers.get(src_l)
            dst_im = layers.get(dst_l)
            if src_im is not None and dst_im is not None and w > 0 and h > 0:
                try:
                    region = src_im.crop((sx, sy, sx + w, sy + h))
                    if dst_l == "0":
                        if region.mode == "RGBA" and mask == 14:
                            dst_im.paste(region, (dx, dy), region)
                        else:
                            dst_im.paste(region.convert("RGB"), (dx, dy))
                        mark_dirty(dx, dy, dx + w, dy + h)
                    else:
                        dst_im.paste(region, (dx, dy))
                except Exception:
                    pass
            if dst_l != "0":
                emit(inst)
                sys.stdout.flush()
            continue

        if op == "rect" and len(args) >= 5:
            layer = args[0]
            pending_rect[layer] = (int(args[1]), int(args[2]), int(args[3]), int(args[4]))
            if layer != "0":
                emit(inst)
                sys.stdout.flush()
            continue

        if op == "cfill" and len(args) >= 6:
            mask, layer, r, g, b, a = int(args[0]), args[1], int(args[2]), int(args[3]), int(args[4]), int(args[5])
            rect = pending_rect.pop(layer, None)
            dst_im = layers.get(layer)
            if rect is not None and dst_im is not None:
                rx, ry, rw, rh = rect
                draw = ImageDraw.Draw(dst_im)
                color = (r, g, b) if layer == "0" else (r, g, b, a)
                draw.rectangle([rx, ry, rx + rw - 1, ry + rh - 1], fill=color)
                if layer == "0":
                    mark_dirty(rx, ry, rx + rw, ry + rh)
            if layer != "0":
                emit(inst)
                sys.stdout.flush()
            continue

        if op in ("reset", "push", "pop", "clip", "start", "line", "arc", "curve", "close", "cstroke"):
            if args and args[0] == "0":
                continue
            emit(inst)
            sys.stdout.flush()
            continue

        if op == "move" and len(args) >= 5:
            layer, parent, x, y, z = args[0], args[1], int(args[2]), int(args[3]), args[4]
            if parent == "0":
                emit(format_guac(["move", layer, parent, str(int(round(x * scale))), str(int(round(y * scale))), z]))
            else:
                emit(inst)
            sys.stdout.flush()
            continue

        if op == "transfer" and len(args) >= 9:
            src_l, sx, sy, w, h, fn, dst_l, dx, dy = (
                args[0], int(args[1]), int(args[2]), int(args[3]), int(args[4]),
                args[5], args[6], int(args[7]), int(args[8]),
            )
            src_im = layers.get(src_l)
            dst_im = layers.get(dst_l)
            if src_im is not None and dst_im is not None and w > 0 and h > 0:
                try:
                    region = src_im.crop((sx, sy, sx + w, sy + h))
                    if dst_l == "0":
                        dst_im.paste(region.convert("RGB"), (dx, dy))
                        mark_dirty(dx, dy, dx + w, dy + h)
                    else:
                        dst_im.paste(region, (dx, dy))
                except Exception:
                    pass
            if dst_l != "0":
                emit(inst)
                sys.stdout.flush()
            continue

        if op == "sync":
            if args:
                last_sync_ts = args[0]
            if not congested:
                flush_dirty(force=False)
            emit(inst)
            sys.stdout.flush()
            continue

        # All other instructions (cursor, clipboard, name, ack, pipe, "", nop, etc.)
        emit(inst)
        sys.stdout.flush()


if __name__ == "__main__":
    main()
