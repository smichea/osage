// SPDX-FileCopyrightText: The osage contributors
// SPDX-License-Identifier: MIT OR Apache-2.0

// Browser diagnostic for an uploaded pair of RGBA8 arrays. The native
// texture handle is specific to the Three r187 WebGL renderer.
export function checkFoliageLevels(renderer,large,small){
  const gl=renderer.getContext();
  function texture(mesh,side){
    const map=renderer.properties.get(mesh.material).uniforms.foliageImages.value;
    const handle=renderer.properties.get(map).__webglTexture;
    const {width,height,depth}=map.image;
    if(!handle || width!==side || height!==side || depth!==12)throw Error('Missing foliage texture');
    return handle;
  }
  const full=texture(large,128),box=texture(small,64);
  const old=gl.getParameter(gl.READ_FRAMEBUFFER_BINDING),fb=gl.createFramebuffer();
  function read(handle,level,layer,size,bytes){
    gl.framebufferTextureLayer(gl.READ_FRAMEBUFFER,gl.COLOR_ATTACHMENT0,handle,level,layer);
    if(gl.checkFramebufferStatus(gl.READ_FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)
      throw Error('Incomplete foliage level');
    gl.readPixels(0,0,size,size,gl.RGBA,gl.UNSIGNED_BYTE,bytes);
  }
  const mipError=[];
  try{
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,fb);
    for(let k=0;k<7;k++){
      const n=64>>k,a=new Uint8Array(4*n*n),b=new Uint8Array(a.length);
      let max=0;
      for(let layer=0;layer<12;layer++){
        read(full,k+1,layer,n,a);
        read(box,k,layer,n,b);
        for(let i=0;i<a.length;i++)max=Math.max(max,Math.abs(a[i]-b[i]));
      }
      mipError.push(max);
    }
    if(gl.getError()!==gl.NO_ERROR)throw Error('Foliage mip read failed');
  }finally{
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER,old);
    gl.deleteFramebuffer(fb);
  }
  function base(level){
    // Leave the active unit and its actual binding as Three expects.
    const type=gl.TEXTURE_2D_ARRAY,previous=gl.getParameter(gl.TEXTURE_BINDING_2D_ARRAY);
    gl.bindTexture(type,full);
    try{
      const prior=gl.getTexParameter(type,gl.TEXTURE_BASE_LEVEL);
      gl.texParameteri(type,gl.TEXTURE_BASE_LEVEL,level);
      if(gl.getTexParameter(type,gl.TEXTURE_BASE_LEVEL)!==level)throw Error('Foliage base level failed');
      return prior;
    }finally{
      gl.bindTexture(type,previous);
    }
  }
  return {mipError,withoutFine(draw){
    const prior=base(1);
    try{
      if(prior!==0)throw Error('Unexpected base level');
      draw();
    }finally{base(prior);}
  }};
}
