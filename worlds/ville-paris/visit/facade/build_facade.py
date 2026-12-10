# SPDX-FileCopyrightText: The osage contributors
# SPDX-License-Identifier: MIT OR Apache-2.0
"""Reconstruct and texture the photographed glass frontage from the first two panoramas."""

import argparse
import hashlib
import json
import math
from pathlib import Path
import struct

import cv2
import numpy as np
from scipy.optimize import brentq, least_squares

from camera import pano_rays, pano_uv

# Observations in the two equirectangular training images, normalized to 1200 x 600.
# The roof trace follows the visible curtain wall, including its narrow glass parapet.
TOP = (
    [(272.5,258),(275,249),(279,241),(284,234.5),(290.5,227),
     (291.1,220.2),(299,214),(306,209.6),(318,203.4),(330,199.2),
     (345,194.6),(360,191.2),(376,188.6),(392,187.2),(411.1,186.7),
     (426,187.8),(439,189.4),(447.7,191.2)],
    [(223.8,251),(224.3,245),(225.1,240.8),(227.1,236.1),
     (227.2,231.4),(231.5,224.7),(236,219.7),(245.5,211.5),
     (252,206.8),(266,198.4),(281,191.1),(300,184.1),
     (326.4,177.1),(352,175),(377.6,175.2)],
)
# Lower limit of unobstructed source detail. The bus cuts into the left of view 1.
BOTTOM = (
    [(269,276),(282,276),(286,285),(291,286.5),(299,286.6),(303.6,287),(304.7,294.7),
     (309,294.2),(336,291.4),(363,289.7),(394,286.6),(420,285),(454,282.4)],
    [(223,301),(231,305.5),(249,304),(278,303),(309,299.5),(342,295.2),(392,289.9)],
)
# Vertical construction joints at the curved end, the broad sign bay and the stone party wall.
TIES = np.array([
    [291.1,220.2,227.2,231.4],
    [330.75,212.0,251.0,219.75],[411.75,199.5,329.0,190.5],
    [447.75,191.25,377.75,175.0],
])
FRAME = (600,1200)
SOURCE_IDS = ("040436c2-25e4-4294-a769-87a73fa8bb8f","036454d5-cc24-4880-bbe3-759e2b58f83b")
SEQUENCE = "9d9f36f9-f6fd-4411-8806-a3c8900f102e"
DENSITY = 32  # atlas texels per metre


def curve(u, trace):
    xp, yp = np.array(trace).T
    return np.interp(u,xp,yp)


def in_glass(u,v,station,margin=0):
    return ((u >= TOP[station][0][0]-margin) & (u <= TOP[station][-1][0]+8+margin)
            & (v >= curve(u,TOP[station])-margin) & (v <= curve(u,BOTTOM[station])+margin))


def gather_matches(images):
    descriptors, pixels = [], []
    sift=cv2.SIFT_create(nfeatures=5500,contrastThreshold=.009)
    for i,image in enumerate(images):
        h,w=image.shape[:2]
        # Restrict the descriptor context to the photographed front and its immediate boundary.
        scale=w/1200
        x0=int((TOP[i][0][0]-4)*scale)
        x1=int((TOP[i][-1][0]+14)*scale)
        y0=int(160*scale)
        y1=int(310*scale)
        gray=cv2.cvtColor(image[y0:y1,x0:x1],cv2.COLOR_BGR2GRAY)
        kp,des=sift.detectAndCompute(gray,None)
        uv=(np.array([p.pt for p in kp])+[x0+.5,y0+.5])/scale-.5
        valid=in_glass(*uv.T,i,-.6)
        descriptors.append(des[valid])
        pixels.append(uv[valid])
    matcher=cv2.BFMatcher()
    forward=matcher.knnMatch(*descriptors,k=2)
    reverse=matcher.match(descriptors[1],descriptors[0])
    back={m.queryIdx:m.trainIdx for m in reverse}
    pairs=[(m.queryIdx,m.trainIdx) for m,n in forward if m.distance<.76*n.distance and back.get(m.trainIdx)==m.queryIdx]
    a,b=np.asarray(pairs).T
    return np.column_stack((pixels[0][a],pixels[1][b]))


def triangulate(matches,poses):
    r1=pano_rays(matches[:,:2],poses[0],FRAME)
    r2=pano_rays(matches[:,2:],poses[1],FRAME)
    p1,p2=np.array([p['eye'] for p in poses])
    rays=np.stack((r1,-r2),axis=-1)
    # Two unknown depths for each independent pair of non-parallel rays.
    rt=rays.transpose(0,2,1)
    depths=np.linalg.solve(rt@rays,(rt@(p2-p1))[:,:,None])[:,:,0]
    q1=p1+depths[:,0,None]*r1
    q2=p2+depths[:,1,None]*r2
    return (q1+q2)/2,np.linalg.norm(q1-q2,axis=1)


def fit_profile(matches,poses):
    xyz,gap=triangulate(matches,poses)
    anchors,_=triangulate(TIES,poses)
    eye=np.array(poses[0]['eye'])
    def polar(p):
        d=p[:,[0,2]]-eye[[0,2]]
        return np.arctan2(d[:,0],-d[:,1]),np.linalg.norm(d,axis=1)
    # Work in a chart centred on the frontage to avoid the south meridian seam.
    axis=math.atan2(anchors[1,0]-eye[0],-(anchors[1,2]-eye[2]))
    def profile_coords(p):
        angles,d=polar(p)
        return (angles-axis+np.pi)%(2*np.pi)-np.pi,d
    xa,da=profile_coords(anchors)
    xx,dd=profile_coords(xyz)
    origin_expected=np.interp(xx,xa,da)
    use=(gap<1.3)&(xx>=xa.min())&(xx<=xa.max())&(abs(dd-origin_expected)<9)&(xyz[:,1]>2)
    if np.sum(use)<16:
        raise ValueError(f"Insufficient consistent two-view matches: {sum(use)}")
    x,d=xx[use],dd[use]
    knots=np.unique(np.r_[xa,np.linspace(xa.min(),xa.max(),24)])
    prior=np.interp(knots,xa,da)
    def residual(r):
        # Penalise sharp changes in the depth gradient. The wall may curve.
        gradients=np.diff(r)/np.diff(knots)
        return np.r_[np.interp(x,knots,r)-d,2.5*(np.interp(xa,knots,r)-da),
                     np.diff(gradients)*.018,(r-prior)*.16]
    solved=least_squares(residual,prior,loss='soft_l1',f_scale=.32).x
    angles=knots+axis
    xz=eye[[0,2]]+np.column_stack((np.sin(angles),-np.cos(angles)))*solved[:,None]
    # Intersect each vertical profile line with the observed silhouette in training image 1.
    tops=[]
    for x0,z0 in xz:
        def edge(y):
            u,v=pano_uv(np.array([x0,y,z0]),poses[0],FRAME)
            return v-curve(u,TOP[0])
        tops.append(brentq(edge,1.,52.))
    return xz,np.array(tops),{'sift_pairs':len(matches),'profile_inliers':int(sum(use)),
            'median_ray_gap_m':float(np.median(gap[use])),
            'median_radial_fit_error_m':float(np.median(abs(np.interp(x,knots,solved)-d)))}


def bake(xz,tops,images,poses):
    lengths=np.r_[0,np.cumsum(np.linalg.norm(np.diff(xz,axis=0),axis=1))]
    height=float(max(tops))
    w,h=math.ceil(lengths[-1]*DENSITY),math.ceil(height*DENSITY)
    s=(np.arange(w)+.5)*lengths[-1]/w
    y=(1-(np.arange(h)+.5)/h)*height
    pts=np.empty((h,w,3),np.float64)
    pts[:,:,0]=np.interp(s,lengths,xz[:,0])
    pts[:,:,2]=np.interp(s,lengths,xz[:,1])
    pts[:,:,1]=y[:,None]
    tex=np.empty((h,w,3),np.float32)
    tex[:]=[58,56,52] # Unobserved base, BGR
    colors=[]
    fits=[]
    lon=[]
    for i,(im,p) in enumerate(zip(images,poses)):
        u,v=pano_uv(pts,p,im.shape)
        colors.append(cv2.remap(im,u.astype('float32'),v.astype('float32'),cv2.INTER_LINEAR))
        x=(u+.5)*1200/im.shape[1]-.5
        yy=(v+.5)*600/im.shape[0]-.5
        # At an oblique view a wall patch can collapse onto a single row or column
        # of source pixels. Require at least eight source pixels per metre in
        # the worst-sampled direction, even where a rectangular mask contains it.
        uy,ux=np.gradient(u)
        vy,vx=np.gradient(v)
        trace=ux**2+uy**2+vx**2+vy**2
        det=(ux*vy-uy*vx)**2
        low=np.sqrt(np.maximum(0,(trace-np.sqrt(np.maximum(0,trace**2-4*det)))/2))
        fits.append(in_glass(x,yy,i,.10)&(low*DENSITY>=8.))
        lon.append(x)
    # View 1 sees the lettering frontally. Use view 2 on the side wing and
    # beyond view 1's bus. Keep the red sign and its thin mullions single-exposure.
    weight=np.clip((lon[0]-410)/3,0,1)
    w0=fits[0]*(1-weight)
    w1=fits[1]*weight
    only0=fits[0]&~fits[1]
    only1=fits[1]&~fits[0]
    w0[only0]=1
    w1[only1]=1
    active=(w0+w1)>0
    tex[active]=((colors[0]*w0[:,:,None]+colors[1]*w1[:,:,None])[active]/(w0[active]+w1[active])[:,None])
    wall=y[:,None]<=np.interp(s,lengths,tops)
    diag={'atlas_size':[w,h],'wall_area_sampled_fraction':float((active&wall).sum()/wall.sum()),
          'train1_primary_texels':int(((w0>=w1)&active&wall).sum()),'train2_primary_texels':int(((w1>w0)&active&wall).sum())}
    return np.uint8(np.round(tex)),lengths,height,diag


class Glb:
    def __init__(self,path):
        src=path.read_bytes()
        length,kind=struct.unpack_from('<I4s',src,12)
        assert kind==b'JSON'
        self.doc=json.loads(src[20:20+length])
        blen,bkind=struct.unpack_from('<I4s',src,20+length)
        assert bkind==b'BIN\0'
        self.bin=bytearray(src[28+length:28+length+blen][:self.doc['buffers'][0]['byteLength']])

    def view(self,blob):
        self.bin.extend(b'\0'*(-len(self.bin)%4))
        start=len(self.bin)
        self.bin.extend(blob)
        views=self.doc['bufferViews']
        views.append({'buffer':0,'byteOffset':start,'byteLength':len(blob)})
        return len(views)-1

    def accessor(self,array,kind,component,bounds=False):
        a=np.ascontiguousarray(array,dtype='<f4' if component==5126 else '<u2')
        desc={'bufferView':self.view(a.tobytes()),'count':len(a),'componentType':component,'type':kind}
        if bounds:desc.update(min=a.min(0).tolist(),max=a.max(0).tolist())
        acc=self.doc['accessors']
        acc.append(desc)
        return len(acc)-1

    def write(self,path):
        self.doc['buffers'][0]['byteLength']=len(self.bin)
        self.bin.extend(b'\0'*(-len(self.bin)%4))
        js=json.dumps(self.doc,ensure_ascii=True,separators=(',',':')).encode()
        js+=b' '*(-len(js)%4)
        size=12+8+len(js)+8+len(self.bin)
        path.write_bytes(struct.pack('<4sII',b'glTF',2,size)+struct.pack('<I4s',len(js),b'JSON')+js
                         +struct.pack('<I4s',len(self.bin),b'BIN\0')+self.bin)


def mask_replaced_faces(glb,xz,tops,poses):
    """Keep collision faces but mask the coarse surfaces replaced by the photographic front."""
    # Dense train-view ray fan sampling catches both triangles of a source wall,
    # and repeated surfaces in adjoining IGN building parts. This only changes their material.
    samples=[]
    for i in range(len(xz)-1):
        for f in np.linspace(.005,.995,16):
            x,z=(1-f)*xz[i]+f*xz[i+1]
            height=(1-f)*tops[i]+f*tops[i+1]
            samples.extend((x,y,z) for y in np.linspace(.03,height-.03,40))
    points=np.asarray(samples)
    doc=glb.doc
    def values(index):
        acc=doc['accessors'][index]
        view=doc['bufferViews'][acc['bufferView']]
        dtype={5126:'<f4',5123:'<u2',5125:'<u4'}[acc['componentType']]
        width={'VEC3':3,'SCALAR':1}[acc['type']]
        return np.frombuffer(glb.bin,dtype=dtype,count=width*acc['count'],
                             offset=view.get('byteOffset',0)+acc.get('byteOffset',0)).reshape(-1,width).copy()
    mask=len(doc['materials'])
    doc['materials'].append({'name':'Replaced mapped surfaces · collision retained',
        'alphaMode':'MASK','alphaCutoff':.5,'pbrMetallicRoughness':{'baseColorFactor':[0,0,0,0]}})
    counts={}
    for node in doc['nodes']:
        if node['name'] not in ('collider/BATIMENT0000000241922895',
                                'collider/BATIMENT0000000241922970',
                                'collider/BATIMENT0000000241922974'):
            continue
        mesh=doc['meshes'][node['mesh']]
        replaced=0
        new=[]
        for part in mesh['primitives']:
            positions=values(part['attributes']['POSITION'])
            faces=values(part['indices']).reshape(-1,3)
            hit=np.zeros(len(faces),bool)
            for pose in poses:
                eye=np.asarray(pose['eye'])
                rays=points-eye
                for j,(v0,v1,v2) in enumerate(positions[faces]):
                    if hit[j]:continue
                    edge1,edge2=v1-v0,v2-v0
                    a=np.cross(rays,edge2)
                    den=a@edge1
                    valid=abs(den)>1e-8
                    if not valid.any():continue
                    b=eye-v0
                    q=np.cross(b,edge1)
                    det=den[valid]
                    u=(a[valid]@b)/det
                    v=(rays[valid]@q)/det
                    t=(edge2@q)/det
                    hit[j]=np.any((u>=0)&(v>=0)&(u+v<=1)&(t>.001)&(t<1.0003))
            # The native solver numbers triangles in primitive traversal order.
            # Partition contiguous runs so visual substitution preserves each collider's face IDs.
            edges=np.r_[0,np.flatnonzero(hit[1:]!=hit[:-1])+1,len(hit)]
            for start,end in zip(edges[:-1],edges[1:]):
                new.append({**part,'indices':glb.accessor(faces[start:end].flatten(),'SCALAR',5123),
                            'material':mask if hit[start] else part['material']})
            replaced+=int(hit.sum())
        mesh['primitives']=new
        counts[node['name']]=replaced
    return counts


def add_front(glb,xz,tops,lengths,atlas,height,eye):
    doc=glb.doc
    img=doc.setdefault('images',[])
    image_index=len(img)
    img.append({'bufferView':glb.view(cv2.imencode('.png',atlas)[1].tobytes()),'mimeType':'image/png'})
    textures=doc.setdefault('textures',[])
    texture_index=len(textures)
    textures.append({'source':image_index})
    mat={'name':'MCJP · observed glazing · Panoramax',
         'doubleSided':True,'pbrMetallicRoughness':{'baseColorTexture':{'index':texture_index},
                                                    'metallicFactor':0,'roughnessFactor':1},
         'extensions':{'KHR_materials_unlit':{}}}
    materials=doc['materials']
    mat_index=len(materials)
    materials.append(mat)
    used=doc.setdefault('extensionsUsed',[])
    if 'KHR_materials_unlit' not in used:used.append('KHR_materials_unlit')
    pos=[]
    uv=[]
    norm=[]
    indices=[]
    for j in range(len(xz)-1):
        dx,dz=xz[j+1]-xz[j]
        n=np.array([-dz,0,dx])
        n/=np.linalg.norm(n)
        look=np.r_[eye[0]-xz[j,0],0,eye[2]-xz[j,1]]
        face=[0,1,2,2,1,3]
        if np.dot(n,look)<0:
            n=-n
            face=[0,2,1,2,3,1]
        start=len(pos)
        for k in (j,j+1):
            for y in (tops[k],0):
                pos.append([xz[k,0],y,xz[k,1]])
                uv.append([lengths[k]/lengths[-1],1-y/height])
                norm.append(n)
        indices.extend(start+i for i in face)
    primitive={'attributes':{'POSITION':glb.accessor(pos,'VEC3',5126,True),'NORMAL':glb.accessor(norm,'VEC3',5126),
                             'TEXCOORD_0':glb.accessor(uv,'VEC2',5126)},
               'indices':glb.accessor(indices,'SCALAR',5123),'material':mat_index}
    mesh_index=len(doc['meshes'])
    doc['meshes'].append({'name':'photo-curtain','primitives':[primitive]})
    node_index=len(doc['nodes'])
    doc['nodes'].append({'name':'visual/MCJP-curtain','mesh':mesh_index,
        'extras':{'sourceSequence':SEQUENCE,'sourcePhotos':list(SOURCE_IDS),'licence':'etalab-2.0','credit':'benoît c mdp / Panoramax, 2025-07-29'}})
    doc['scenes'][doc.get('scene',0)]['nodes'].append(node_index)
    # Replace the cartographic selection colour with neutral limestone on the roof and anonymous sides.
    for node in doc['nodes']:
        if node.get('name')=='collider/BATIMENT0000000241922974':
            for prim in doc['meshes'][node['mesh']]['primitives']:
                material=doc['materials'][prim['material']]
                if material.get('alphaMode','OPAQUE')=='OPAQUE':
                    material['pbrMetallicRoughness']['baseColorFactor']=[.47,.43,.38,1]
    return len(indices)//3


def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('block',type=Path)
    ap.add_argument('cameras',type=Path)
    ap.add_argument('out',type=Path)
    a=ap.parse_args()
    a.out.mkdir(parents=True,exist_ok=True)
    document=json.loads((a.cameras/'poses.json').read_text(encoding='utf-8'))
    poses=document[:2]
    if len(poses)!=2:
        raise ValueError('Both training poses are required')
    paths=[a.cameras/f'station{i}.jpg' for i in (1,2)]
    images=[cv2.imread(str(p)) for p in paths]
    matches=gather_matches(images)
    xz,tops,fit=fit_profile(matches,poses)
    atlas,lengths,height,data=bake(xz,tops,images,poses)
    cv2.imwrite(str(a.out/'atlas.jpg'),atlas,[cv2.IMWRITE_JPEG_QUALITY,92])
    glb=Glb(a.block)
    masked=mask_replaced_faces(glb,xz,tops,poses)
    faces=add_front(glb,xz,tops,lengths,atlas,height,poses[0]['eye'])
    target=a.out/'facade.glb'
    glb.write(target)
    sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
    report={'fit_sources':[{'id':i,'sha256':sha(p),'url':f'https://api.panoramax.xyz/api/collections/{SEQUENCE}/items/{i}'}
                           for i,p in zip(SOURCE_IDS,paths)],'source_credit':'benoît c mdp / Panoramax, 2025-07-29, Licence Ouverte 2.0',
            'base_glb_sha256':sha(a.block),'output_sha256':sha(target),'output_bytes':target.stat().st_size,
            'photo_wall_triangles':faces,'masked_coarse_triangles':masked,'length_m':float(lengths[-1]),'max_top_m':float(height),
            'profile_x_y_z':np.column_stack((xz[:,0],tops,xz[:,1])).tolist(),**fit,**data}
    (a.out/'facade-build.json').write_text(json.dumps(report,indent=2,ensure_ascii=False),encoding='utf-8')
    print(json.dumps({k:v for k,v in report.items() if k not in ['profile_x_y_z','fit_sources','source_credit']}))


if __name__=='__main__': main()
