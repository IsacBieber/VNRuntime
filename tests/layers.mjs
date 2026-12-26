import assert from 'node:assert/strict';
import { createLayerPainter } from '../web/layers.mjs';

let seed = 712539;
function random(n) { seed=(Math.imul(seed,1664525)+1013904223)>>>0; return (seed>>>4)%n; }
function rectangle(w,h) {
  const l=random(w),t=random(h);
  return [l,t,l+1+random(w-l),t+1+random(h-t)];
}
function image(w,h,extent) {
  const data=new Uint8ClampedArray(w*h*4);
  for(let y=extent[1];y<extent[3];y++)for(let x=extent[0];x<extent[2];x++){
    const i=(x+y*w)*4;
    for(let k=0;k<4;k++)data[i+k]=random(256);
  }
  return {naturalWidth:w,naturalHeight:h,data,extent};
}
function tint(bytes,mode){
  for(let i=0;i<bytes.length;i+=4){
    bytes[i]+=mode===1?20:-11;
    bytes[i+1]+=mode===1?1:-11;
  }
}
// Scalar straight-alpha canvas. Covers subrect source and destination strides.
function surface(w,h){
  const listeners=new Map();
  const canvas={width:w,height:h,addEventListener(name,fn){
    assert(!listeners.has(name));listeners.set(name,fn);
  },dispatch(name){listeners.get(name)?.call(this);}};
  const bytes=new Uint8ClampedArray(w*h*4);
  const visit=(x,y,a,b,fn)=>{
    assert(a>0&&b>0&&x>=0&&y>=0&&x+a<=w&&y+b<=h);
    for(let j=0;j<b;j++)for(let i=0;i<a;i++)fn(((y+j)*w+x+i)*4,(j*a+i)*4,i,j);
  };
  return {canvas,bytes,loss:false,isContextLost(){return this.loss;},
    clearRect(x,y,a,b){visit(x,y,a,b,k=>bytes.fill(0,k,k+4));},
    drawImage(src,...args){
      const {data,naturalWidth:u,naturalHeight:v}=src;
      if(args.length===2)args=[0,0,u,v,...args,u,v];
      const [sx,sy,a,b,x,y,dx,dy]=args;
      assert(x===sx&&y===sy&&dx===a&&dy===b&&sx+a<=u&&sy+b<=v);
      visit(x,y,Math.min(w-x,a),Math.min(h-y,b),(k,_,i,j)=>{
        const p=(sx+i+(sy+j)*u)*4;
        const alpha=data[p+3]/255,old=(1-alpha)*bytes[k+3]/255,total=alpha+old;
        if(!total)return;
        for(let c=0;c<3;c++)bytes[k+c]=(data[p+c]*alpha+bytes[k+c]*old)/total;
        bytes[k+3]=255*total;
      });
    },
    getImageData(x,y,a,b){
      const data=new Uint8ClampedArray(a*b*4);
      visit(x,y,a,b,(k,i)=>data.set(bytes.subarray(k,k+4),i));
      return {data,a,b};
    },
    putImageData({data,a,b},x,y){
      visit(x,y,a,b,(k,i)=>{
        if(data[i+3])bytes.set(data.subarray(i,i+4),k);
        else bytes.fill(0,k,k+4);
      });
    }
  };
}
const engine=createLayerPainter(tint);
let partial=0,draws=0;
for(const [w,h] of [[1,1],[3,7],[17,11],[52,23],[29,38],[91,54]]){
  const ctx=surface(w,h);
  let base=image(w,h,rectangle(w,h));
  let overlay=image(w,h,rectangle(w,h));
  const reference=surface(w,h);
  function compare(mode,extent=overlay?.extent){
    reference.clearRect(0,0,w,h);reference.drawImage(base,0,0);
    if(overlay)reference.drawImage(overlay,0,0);
    if(mode){
      const px=reference.getImageData(0,0,w,h);
      tint(px.data,mode);reference.putImageData(px,0,0);
    }
    const area=engine.draw(ctx,base,overlay,w,h,mode,base.extent,extent);
    assert.deepEqual(ctx.bytes,reference.bytes);
    ++draws;if(area)++partial;
    return area;
  }
  for(let i=0;i<200;i++){
    if(i%31===0)base=image(w,h,rectangle(w,h));
    const mode=(i/23|0)%3;
    const dw=w+random(3),dh=h+random(4);
    overlay=image(dw,dh,rectangle(w,h));
    const area=compare(mode);
    if(i%31===0||i%23===0)assert.equal(area,null);
  }
  assert(compare(2));
  for(const extent of [null,[],[0,0,w+1,h],[0,0,w,Infinity],[0,0,1,.9],[-1,0,1,1],[0,0,0,h]]){
    assert.equal(compare(2,extent),null);
    assert.equal(compare(2),null);
    assert(compare(2));
  }
  for(const event of ['contextrestored','contextlost']){
    ctx.canvas.dispatch(event);
    ctx.clearRect(0,0,w,h);
    assert.equal(compare(2),null);
    assert(compare(2));
  }
  engine.invalidate(ctx.canvas);assert.equal(compare(2),null);
  ctx.loss=true;assert.equal(compare(2),null);ctx.loss=false;assert.equal(compare(2),null);
  const old=ctx.drawImage;ctx.drawImage=()=>{throw Error('unavailable');};
  assert.throws(()=>compare(2),/unavailable/);
  ctx.drawImage=old;
  assert.equal(compare(2),null);
  overlay=null;assert.equal(compare(2),null);
  overlay=image(w,h,[0,0,1,1]);const bounds=overlay.extent.slice();
  assert.equal(compare(2,bounds),null);bounds.fill(w+1);
  overlay=image(w,h,[w-1,h-1,w,h]);
  assert.deepEqual(compare(2),[0,0,w,h]);
}
assert(partial>1100);
console.log('Canvas layers',draws,'matched frames,',partial,'partial redraws');
