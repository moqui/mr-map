// A tiled, deflated Float32 GeoTIFF with the floating point predictor, as GLO-30 publishes. Synthetic heights.
window.syntheticTiff=async function syntheticTiff(size,tileSize,west,north,step,height){
    const across=size/tileSize,tiles=[];
    for(let ty=0;ty<across;ty++)for(let tx=0;tx<across;tx++){
        const raw=new Uint8Array(tileSize*tileSize*4),row=tileSize*4;
        for(let y=0;y<tileSize;y++){
            const r=new Uint8Array(row);
            for(let x=0;x<tileSize;x++){
                const b=new Uint8Array(new Float32Array([height(tx*tileSize+x,ty*tileSize+y)]).buffer);
                for(let k=0;k<4;k++)r[k*tileSize+x]=b[3-k];
            }
            for(let i=row-1;i>0;i--)r[i]=(r[i]-r[i-1])&255;
            raw.set(r,y*row);
        }
        tiles.push(new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new CompressionStream("deflate"))).arrayBuffer()));
    }
    const tags=[[256,3,1,[size]],[257,3,1,[size]],[258,3,1,[32]],[259,3,1,[8]],[317,3,1,[3]],[322,3,1,[tileSize]],[323,3,1,[tileSize]],
        [324,4,tiles.length,null],[325,4,tiles.length,tiles.map(t=>t.length)],[339,3,1,[3]],[33550,12,3,[step,step,0]],[33922,12,6,[0,0,0,west,north,0]]];
    const ifd=8,extra=ifd+2+tags.length*12+4;
    let cursor=extra;const blocks=[];
    const place=(bytes)=>{const at=cursor;blocks.push([at,bytes]);cursor+=bytes.length;return at;};
    const encode=(type,values)=>{const b=new DataView(new ArrayBuffer(values.length*(type===12?8:type===4?4:2)));
        values.forEach((v,i)=>type===12?b.setFloat64(i*8,v,true):type===4?b.setUint32(i*4,v,true):b.setUint16(i*2,v,true));return new Uint8Array(b.buffer);};
    const offsetsAt=place(new Uint8Array(tiles.length*4));
    const entries=tags.map(([tag,type,n,values])=>{
        const bytes=values?encode(type,values):null;
        return {tag,type,n,inline:bytes&&bytes.length<=4?bytes:null,at:bytes&&bytes.length>4?place(bytes):tag===324?offsetsAt:0};
    });
    const tileOffsets=tiles.map(t=>place(t));
    blocks[0][1]=encode(4,tileOffsets);
    const file=new Uint8Array(Math.max(cursor,65536)),view=new DataView(file.buffer);
    file.set([0x49,0x49,42,0]);view.setUint32(4,ifd,true);view.setUint16(ifd,tags.length,true);
    entries.forEach((e,i)=>{
        const at=ifd+2+i*12;view.setUint16(at,e.tag,true);view.setUint16(at+2,e.type,true);view.setUint32(at+4,e.n,true);
        if(e.inline)file.set(e.inline,at+8);else view.setUint32(at+8,e.at,true);
    });
    for(const [at,bytes] of blocks)file.set(bytes,at);
    return file;
};
