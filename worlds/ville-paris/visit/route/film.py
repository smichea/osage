# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Film the mapped crossing and compare two native frames with matching street photographs."""
import argparse
import json
import os
from pathlib import Path
import sys
import subprocess
import tempfile

import cv2
import numpy as np
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(0, str(Path(__file__).resolve().parents[1]/'facade'))
from camera import perspective_photo
from render import file_hash, native, save_json, write_replay

FPS, SPEED = 20, 1.75
WIDTH, HEIGHT = 1120, 700
FOV = 58


def unit(vec):
    return vec / np.linalg.norm(vec)


def smooth(x):
    x = np.clip(x, 0, 1)
    return x*x*(3-2*x)


def timeline(route):
    rows = route['route']
    xs = np.array([p['distance_m'] for p in rows])
    points = np.array([p['xz'] for p in rows])
    ground=np.array([p['y'] for p in rows])
    def position(s):
        return np.array([np.interp(s,xs,points[:,dim]) for dim in range(2)])
    first, second = (route['stops'][i] for i in ('5','3'))
    s1, s2 = [v['distance_m'] for v in (first,second)]
    end5 = round(s1/SPEED*FPS)
    begin2 = end5+5*FPS
    end3 = begin2+round((s2-s1)/SPEED*FPS)
    stop_times = {'5':(end5,begin2-1),'3':(end3,end3+5*FPS-1)}
    eyes, aims, distances = [], [], []
    for tick in range(end3+5*FPS):
        if tick<=end5:
            s=s1*tick/end5
        elif tick<begin2:
            s=s1
        else:
            s=np.interp(tick,[begin2,end3],[s1,s2])
        p=position(s)
        local_height=np.interp(s,[0,s1,s2],[1.72,first['view']['eye'][1]-ground[-2],second['view']['eye'][1]-ground[-1]])
        eye_y=np.interp(s,xs,ground)+local_height
        eye=np.array([p[0],eye_y,p[1]])
        direction=position(s+6)-position(s-1)
        heading=unit(np.array([direction[0],.05*np.linalg.norm(direction),direction[1]]))
        for stop,weight in ((first,smooth((s-s1+18)/18)),(second,smooth((s-s1)/(s2-s1)))):
            towards=np.array(stop['view']['target'])-eye
            heading=unit(heading*(1-weight)+unit(towards)*weight)
        eyes.append(eye.tolist()); aims.append((eye+heading*20).tolist()); distances.append(s)
    for k,(i,_) in stop_times.items():
        assert np.allclose(eyes[i],route['stops'][k]['pose']['eye'],atol=1e-8)
        assert np.dot(unit(np.asarray(aims[i])-eyes[i]),unit(np.asarray(route['stops'][k]['view']['target'])-eyes[i]))>.999999
    return eyes,aims,distances,stop_times


def font(size):
    for path in (Path('C:/Windows/Fonts/segoeui.ttf'), Path('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf')):
        if path.exists():
            return ImageFont.truetype(str(path),size)
    return ImageFont.load_default(size=size)


def labels(bgr, texts, footer):
    image=Image.fromarray(cv2.cvtColor(bgr,cv2.COLOR_BGR2RGB))
    draw=ImageDraw.Draw(image)
    for x,text in texts:
        width=draw.textlength(text,font=font(22))
        draw.rectangle((x,16,x+int(width)+22,54),fill=(25,40,39))
        draw.text((x+11,20),text,font=font(22),fill=(255,255,250))
    draw.rectangle((0,HEIGHT-38,WIDTH,HEIGHT),fill=(25,40,39))
    draw.text((16,HEIGHT-32),footer,font=font(17),fill=(255,255,250))
    return cv2.cvtColor(np.array(image),cv2.COLOR_RGB2BGR)


def compare(photo, frame, station):
    # The identical portrait crop enlarges the facade without rescaling one
    # source differently from the other. Full native and photo frames are saved.
    left = round((.48 if station=='5' else .46)*WIDTH-WIDTH/4)
    x = slice(left,left+WIDTH//2)
    return labels(np.hstack((photo[:,x],frame[:,x])),
                  [(12,'Photographie'),(WIDTH//2+12,'Osage')],
                  'Même position, direction et focale  ·  benoît c mdp / Panoramax, Licence Ouverte 2.0, recadrage')


def film(out, cameras, binary):
    route=json.loads((out/'route-path.json').read_text())
    scene=out/'route.glb'
    if file_hash(scene)!=route['scene_sha256']:
        raise ValueError('The camera route describes a different scene')
    eyes,aims,distances,holds=timeline(route)
    replay=out/'film-replay.json'
    write_replay(replay,[WIDTH,HEIGHT],FOV,eyes,aims,FPS)
    photos={}
    for station in holds:
        view=dict(route['stops'][station]['view'],width=WIDTH,height=HEIGHT,up=[0,1,0],vfov_deg=FOV)
        src=cv2.imread(str(cameras/f'station{station}.jpg'))
        photos[station]=perspective_photo(src,route['stops'][station]['pose'],view)
        cv2.imwrite(str(out/f's{station}-photo.jpg'),photos[station],[cv2.IMWRITE_JPEG_QUALITY,94])
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        frames=Path(tmp)/'native'
        frames.mkdir()
        native(binary,scene,replay,out/'film-render.log','--film',frames)
        paths=sorted(frames.glob('frame-*.png'))
        if len(paths)!=len(eyes):
            raise ValueError(f'Expected {len(eyes)} images, found {len(paths)}')
        video=Path(tmp)/'promenade.webm'
        writer=cv2.VideoWriter(str(video),cv2.CAP_FFMPEG,cv2.VideoWriter_fourcc(*'VP90'),FPS,(WIDTH,HEIGHT))
        if not writer.isOpened():
            raise RuntimeError('No VP9 encoder')
        plates={}
        try:
            for tick,path in enumerate(paths):
                if path.name!=f'frame-{tick:06}.png':
                    raise ValueError(f'Unexpected frame {path}')
                img=cv2.imread(str(path))
                for k,(start,end) in holds.items():
                    if tick==start:
                        plates[k]=compare(photos[k],img,k)
                        cv2.imwrite(str(out/f's{k}-native.jpg'),img,[cv2.IMWRITE_JPEG_QUALITY,94])
                        cv2.imwrite(str(out/f's{k}-compare.jpg'),plates[k],[cv2.IMWRITE_JPEG_QUALITY,94])
                    if start+FPS//2<=tick<=end:
                        img=plates[k]
                if tick==0:
                    cv2.imwrite(str(out/'depart.jpg'),img,[cv2.IMWRITE_JPEG_QUALITY,94])
                writer.write(img)
        finally:
            writer.release()
        reader=cv2.VideoCapture(str(video))
        try:
            if (not reader.isOpened() or round(reader.get(cv2.CAP_PROP_FRAME_COUNT))!=len(eyes)
                or abs(reader.get(cv2.CAP_PROP_FPS)-FPS)>.01):
                raise ValueError('Encoded duration or frame rate changed')
            for t in [0,*[start+FPS for start,_ in holds.values()],len(eyes)-1]:
                reader.set(cv2.CAP_PROP_POS_FRAMES,t); ok,image=reader.read()
                if not ok or image.shape[:2]!=(HEIGHT,WIDTH): raise ValueError(f'Frame {t} unreadable')
        finally:
            reader.release()
        os.replace(video,out/'promenade.webm')
    save_json(out/'film.json',dict(
        scene_sha256=file_hash(scene),binary_sha256=file_hash(binary),replay_sha256=file_hash(replay),
        clip_sha256=file_hash(out/'promenade.webm'),fps=FPS,width=WIDTH,height=HEIGHT,vfov_deg=FOV,
        frames=len(eyes),duration_s=len(eyes)/FPS,distance_m=distances[-1],walk_speed_m_s=SPEED,
        station_stops={k:dict(hold_from_s=a/FPS,comparison_from_s=(a+FPS//2)/FPS,end_s=(b+1)/FPS,
                              distance_m=route['stops'][k]['distance_m'],
                              pano_sha256=file_hash(cameras/f'station{k}.jpg'),
                              raw_native_jpeg_sha256=file_hash(out/f's{k}-native.jpg'),
                              reference_jpeg_sha256=file_hash(out/f's{k}-photo.jpg')) for k,(a,b) in holds.items()},
        acquisition='Native, level-up camera replay. Street panoramas extracted at the same calibrated eye, direction, up and FOV.',
        physics='Camera follows the route at pedestrian height. The support traversal is evaluated separately.'))
    print((out/'film.json').read_text(),flush=True)


def delivery_encode(out, ffmpeg):
    """Compress the verified capture for transfer and check the two photographic stops."""
    path=out/'promenade.webm'
    receipt=json.loads((out/'film.json').read_text())
    source=file_hash(path)
    if source!=receipt['clip_sha256']:
        raise ValueError('Input clip does not match the capture receipt')
    if 'delivery' in receipt:
        return
    with tempfile.TemporaryDirectory(dir=out) as tmp:
        compact=Path(tmp)/'promenade.webm'
        subprocess.run([ffmpeg,'-nostdin','-v','error','-i',path,'-an','-pix_fmt','yuv420p',
                        '-c:v','libvpx-vp9','-crf','34','-b:v','480k','-row-mt','1',
                        '-threads','4','-deadline','realtime','-cpu-used','6','-g','80',compact],check=True)
        a,b=cv2.VideoCapture(str(path)),cv2.VideoCapture(str(compact))
        try:
            if (round(b.get(cv2.CAP_PROP_FRAME_COUNT))!=receipt['frames']
                or abs(b.get(cv2.CAP_PROP_FPS)-receipt['fps'])>.01):
                raise ValueError('Delivery encode changed the clip timing')
            checks={}
            times=[0]+[s['comparison_from_s']+.6 for s in receipt['station_stops'].values()]
            for t in times:
                i=round(t*receipt['fps'])
                for reader in (a,b): reader.set(cv2.CAP_PROP_POS_FRAMES,i)
                ok,src=a.read();good,img=b.read()
                if not ok or not good or img.shape!=src.shape: raise ValueError(f'Missing frame {i}')
                checks[str(i)]=round(cv2.PSNR(src,img),2)
                if checks[str(i)]<28: raise ValueError(f'Excess loss at frame {i}')
        finally:
            a.release();b.release()
        raw_bytes=path.stat().st_size
        receipt['delivery']=dict(source_clip_sha256=source,source_bytes=raw_bytes,psnr_db=checks,
            codec='VP9',rate_target_kbps=480,crf=34,encoded_bytes=compact.stat().st_size)
        receipt['clip_sha256']=file_hash(compact)
        os.replace(compact,path)
        save_json(out/'film.json',receipt)
        print('Delivery encode',receipt['clip_sha256'],receipt['delivery'],flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    for name in ('out','cameras','binary'): parser.add_argument(name,type=Path)
    parser.add_argument('--ffmpeg',type=Path,help='Create a compact VP9 delivery copy')
    parser.add_argument('--reuse-film',action='store_true',help='Use the existing matching capture receipt')
    args=parser.parse_args()
    if not args.reuse_film: film(args.out,args.cameras,args.binary)
    if args.ffmpeg: delivery_encode(args.out,args.ffmpeg)
