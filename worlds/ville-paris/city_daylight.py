# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Prepare a small display panorama with a direction for the replay light."""
from array import array
from hashlib import sha256
import marshal
import math
from platform import machine
from pathlib import Path
import subprocess
import sys

from city_polyhaven import verified_inputs
from visit_bundle import encoded, immutable, read_record, valid_digest, verified_size, write_record

RECIPE = sha256(marshal.dumps(sys._getframe().f_code)).hexdigest()

ROOT = Path(__file__).resolve().parents[2]
NAME = "kloofendal_48d_partly_cloudy_puresky"
SOURCE = f"assets/polyhaven/{NAME}/{NAME}_4k.hdr"


def sun_direction(values,width,height):
    """Use the same axes and pixel centres as the inward Three.js sphere."""
    if width!=2*height or len(values)!=3*width*height or height<64:
        raise ValueError("Invalid daylight dimensions")
    def luminance(i):
        return .2126*values[3*i]+.7152*values[3*i+1]+.0722*values[3*i+2]
    def direction(i):
        row,col = divmod(i,width)
        phi = math.tau*(col+.5)/width
        theta = math.pi*(row+.5)/height
        return (-math.cos(phi)*math.sin(theta),math.cos(theta),math.sin(phi)*math.sin(theta))

    peak = max(range(width*(height//2)),key=luminance)
    axis = direction(peak)
    inner,outer = math.cos(math.radians(2.5)),math.cos(math.radians(5))
    disc,ring = [],[]
    margin = math.ceil(height/36)
    for row in range(max(0,peak//width-margin),min(height//2,peak//width+margin+1)):
        area = math.sin(math.pi*(row+.5)/height)
        for i in range(row*width,(row+1)*width):
            v = direction(i)
            dot = sum(a*b for a,b in zip(axis,v))
            if dot>=inner:
                disc.append((v,area,luminance(i)))
            elif dot>=outer:
                ring.append((area,luminance(i)))
    background = sum(a*y for a,y in ring)/sum(a for a,_ in ring)
    total = [sum(v[k]*area*max(0,y-background) for v,area,y in disc) for k in range(3)]
    length = math.hypot(*total)
    if not math.isfinite(length) or length<=0 or luminance(peak)<=10*background:
        raise ValueError("No distinct daylight sun")
    return [v/length for v in total]


OVERCAST = "assets/polyhaven/kloofendal_overcast_puresky/kloofendal_overcast_puresky_4k.hdr"


def _cached(out, record, limit, clear):
    digest = record.get("image")
    if not valid_digest(digest):
        return None
    path = f"objects/{digest}.bin"
    size = verified_size(out/path, digest)
    if not size or size > limit:
        return None
    result = dict(image=dict(path=path, sha256=digest, bytes=size))
    if clear:
        sun = record.get("sun")
        if not (isinstance(sun, list) and len(sun) == 3
                and all(type(x) in (float, int) and -1 <= x <= 1 for x in sun)
                and sun[1] > 0 and math.isclose(math.hypot(*sun), 1)):
            return None
        result["sun"] = sun
    return result


def _panorama(out, path, width, gain, limit, tool, inputs):
    digest, source = inputs[path]
    if tool is not None:
        key = sha256(encoded([tool, path, digest, width, gain])).hexdigest()
        store = out.resolve()
        index = store.parent/f".{store.name}-daylight-cache"/(key+".json")
        hit = _cached(out, read_record(index, key), limit, path == SOURCE)
        if hit:
            return dict(source=digest, **hit)

    def convert(width,*args):
        return subprocess.check_output(["magick","-limit","thread","1","hdr:-","-filter","Box",
            "-resize",f"{width}x{width//2}!",*args],input=source)

    result = dict(source=digest)
    if path == SOURCE:
        linear = array("f",convert(1024,"-define","quantum:format=floating-point","-depth","32",
                                   "-endian","LSB","rgb:-"))
        if sys.byteorder!="little":
            linear.byteswap()
        result["sun"] = sun_direction(linear,1024,512)
    # Display curve gx/(1+gx), in linear light before sRGB encoding.
    jpeg = convert(width,"-evaluate","Multiply",str(gain),"-evaluate","Add","100%",
                   "-evaluate","Pow","-1","-negate","-colorspace","sRGB","-strip",
                   "-quality","90","jpeg:-")
    if len(jpeg)>limit or not jpeg.endswith(b"\xff\xd9") or not jpeg.startswith(b"\xff\xd8"):
        raise ValueError("Unexpected daylight payload")
    result["image"] = immutable(out,"objects",".bin",jpeg)
    if tool is not None:
        write_record(index, dict(key=key, image=result["image"]["sha256"], sun=result.get("sun")))
    return result


def cook(out, *, overcast=False, cache=False):
    inputs = verified_inputs(ROOT, [SOURCE, OVERCAST] if overcast else [SOURCE])
    tool = None
    if cache:
        version = subprocess.check_output(["magick", "-version"])
        tool = [RECIPE, sys.version, sys.platform, machine(), sha256(version).hexdigest()]
    sky = _panorama(out, SOURCE, 2048, 4, 512*1024, tool, inputs)
    if overcast:
        sky["overcast"] = _panorama(out, OVERCAST, 1024, 1, 128*1024, tool, inputs)
    return sky
