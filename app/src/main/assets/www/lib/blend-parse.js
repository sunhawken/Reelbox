import {applyRelativeShape,vertexGroupWeights} from './source-geometry.js';
// Minimal .blend reader: SDNA-driven access to meshes, objects, materials and images.
// No three.js dependency; works in browsers and Node.
export function parseBlend(u8) {
  const td = new TextDecoder('latin1');
  const asc = (o, n) => td.decode(u8.subarray(o, o + n));
  if (asc(0, 7) !== 'BLENDER') throw new Error('Not a .blend file');
  // Blender 5.x uses a 17-byte header and 32-byte block headers.
  const modern = asc(7, 2) === '17';
  if (modern && asc(9, 4) !== '-01v') throw new Error('Unsupported Blender file header');
  const P = modern ? 8 : u8[7] === 95 ? 4 : 8, LE = modern || u8[8] === 118, ver = +(modern ? asc(13, 4) : asc(9, 3));
  if (!LE) throw new Error('Big-endian .blend files are not supported');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const i32 = o => dv.getInt32(o, true), u32 = o => dv.getUint32(o, true), i16 = o => dv.getInt16(o, true), f32 = o => dv.getFloat32(o, true);
  // Saved addresses are opaque 64-bit identifiers, not safe JS Numbers.
  const ptr = o => P === 8 ? dv.getBigUint64(o, true) : u32(o);
  const cstr = (o, n) => { let e = o; while (e < o + n && u8[e]) e++; return new TextDecoder('utf-8').decode(u8.subarray(o, e)); };

  // ---- file blocks ----
  const blocks = [], byPtr = new Map(), scopedPtrs = new Map();
  let group = 0, activeScope = 0;
  const scoped=(g,fn)=>{const old=activeScope;activeScope=g;try{return fn()}finally{activeScope=old}};
  let off = modern ? 17 : 12, dna = null;
  const bh = modern ? 32 : 16 + P;
  while (off + bh <= u8.length) {
    const code = asc(off, 4).replace(/\0/g, ''), len = modern ? Number(dv.getBigUint64(off + 16, true)) : i32(off + 4), old = ptr(off + 8);
    const sdna = i32(modern ? off + 4 : off + 8 + P), count = i32(modern ? off + 24 : off + 12 + P), data = off + bh;
    if (code === 'ENDB') break;
    if(len<0||data+len>u8.length)throw Error('Invalid Blender block length');
    if (code !== 'DATA') group=data;
    const b = { code, len, old, sdna, count, data, group };
    if(modern && code==='DATA' && old){let map=scopedPtrs.get(group);if(!map)scopedPtrs.set(group,map=new Map());map.set(old,b)}
    if (blocks.length >= 1000000) throw new Error('Complex Blender scene: use Blender conversion on Windows, or import a converted GLB');
    blocks.push(b); if (old) byPtr.set(old, b);
    if (code === 'DNA1') dna = b;
    off = data + len;
  }
  if (!dna) throw new Error('No DNA in .blend');

  // ---- SDNA ----
  // Blender aligns fields within the SDNA block, which may itself be unaligned.
  let p=dna.data;
  const end=p+dna.len, al=x=>dna.data+4*Math.ceil((x-dna.data)/4);
  const check=ok=>{if(!ok)throw Error('Invalid Blender schema')};
  function tag(name){check(p+4<=end&&asc(p,4)===name);p+=4}
  function count(size){check(p+4<=end);const n=i32(p);p+=4;check(n>=0&&n<=65536&&n*size<=end-p);return n}
  function strings(){
    const n=count(1),a=[];
    for(let i=0;i<n;i++){
      let e=p;while(e<end&&u8[e])e++;
      check(e<end);a.push(asc(p,e-p));p=e+1;
    }
    p=al(p);return a;
  }
  tag('SDNA');tag('NAME');const names=strings();
  tag('TYPE');const types=strings(),nT=types.length;
  tag('TLEN');check(p+2*nT<=end);
  const tlen=[];for(let i=0;i<nT;i++){tlen.push(i16(p));p+=2}p=al(p);
  tag('STRC');const nS=count(4);
  const structs = [], sByName = new Map();
  for (let i = 0; i < nS; i++) {
    check(p+4<=end);
    const t = i16(p), nf = i16(p + 2); p += 4;
    check(t>=0&&t<nT&&nf>=0&&p+4*nf<=end);
    const fields = new Map(); let o = 0;
    for (let k = 0; k < nf; k++) {
      const ft = types[i16(p)], fn = names[i16(p + 2)]; p += 4;
      const isPtr = fn.includes('*');
      const dims = [...fn.matchAll(/\[(\d+)\]/g)].map(m => +m[1]);
      const n = dims.reduce((a, b) => a * b, 1);
      const clean = fn.replace(/[*()]/g, '').replace(/\[.*$/, '');
      const esz = isPtr ? P : tlen[types.indexOf(ft)];
      fields.set(clean, { off: o, type: ft, isPtr, dims, n, esz });
      o += esz * n;
    }
    const s = { name: types[t], size: tlen[t], fields, index: i };
    structs.push(s); sByName.set(s.name, s);
  }

  // ---- struct views ----
  class V {
    constructor(s, o, group=activeScope) { this.s = typeof s === 'string' ? sByName.get(s) : s; this.o = o; this.group=group; }
    has(f) { return this.s.fields.has(f); }
    f(f) { const d = this.s.fields.get(f); if (!d) return undefined; return d; }
    int(f) { const d = this.f(f); if (!d) return undefined; const o = this.o + d.off; return ['short','ushort','int16_t','uint16_t'].includes(d.type) ? i16(o) : ['char','uchar','int8_t','uint8_t'].includes(d.type) ? u8[o] : i32(o); }
    float(f) { const d = this.f(f); return d ? f32(this.o + d.off) : undefined; }
    floats(f) { const d = this.f(f); if (!d) return null; const a = []; for (let i = 0; i < d.n; i++) a.push(f32(this.o + d.off + i * 4)); return a; }
    p(f) { const d = this.f(f); return d ? ptr(this.o + d.off) : 0; }
    str(f) { const d = this.f(f); return d ? cstr(this.o + d.off, d.n) : ''; }
    sub(f) { const d = this.f(f); return d ? new V(d.type, this.o + d.off,this.group) : null; }
    get name() { const id = this.sub('id'); return id ? id.str('name').slice(2) : ''; }
  }
  const block = pt => pt ? scopedPtrs.get(activeScope)?.get(pt)||byPtr.get(pt) : null;
  const view = pt => { const b = block(pt); return b ? new V(structs[b.sdna], b.data,b.group) : null; };
  const viewAs = (pt, sname) => { const b = block(pt); return b ? new V(sname, b.data,b.group) : null; };
  function list(lb, sname) { // ListBase -> views
    const out = []; let pt = lb ? lb.p('first') : 0, guard = 0;
    while (pt && guard++ < 100000) { const v = sname ? viewAs(pt, sname) : view(pt); if (!v) break; out.push(v); pt = v.p('next'); }
    return out;
  }
  const ofCode = code => blocks.filter(b => b.code === code).map(b => Object.assign(new V(structs[b.sdna], b.data,b.group),{old:b.old}));
  const rawF32 = (pt, n) => { const b = block(pt); if (!b) return null; const c = Math.min(n, b.len >> 2); const a = new Float32Array(c); for (let i = 0; i < c; i++) a[i] = f32(b.data + i * 4); return a; };
  const rawI32 = (pt, n) => { const b = block(pt); if (!b) return null; const c = Math.min(n, b.len >> 2); const a = new Int32Array(c); for (let i = 0; i < c; i++) a[i] = i32(b.data + i * 4); return a; };
  const rawPtrs = (pt, n) => { const b = block(pt); if (!b) return []; const a = []; for (let i = 0; i < n && i * P < b.len; i++) a.push(ptr(b.data + i * P)); return a; };
  const bytes = (pt) => { const b = block(pt); return b && b.len ? u8.subarray(b.data, b.data + b.len) : null; };

  // ---- CustomData layers ----
  function layers(cd) {
    if (!cd) return [];
    const n = cd.int('totlayer'), b = block(cd.p('layers'));
    if (!b || !n) return [];
    const s = sByName.get('CustomDataLayer'), out = [];
    for (let i = 0; i < n; i++) { const v = new V(s, b.data + i * s.size); out.push({ type: v.int('type'), name: v.str('name'), data: v.p('data'), v }); }
    return out;
  }

  function modernAttributes(me) {
    const store=me.sub('attribute_storage');
    if(!store)return [];
    const b=block(store.p('dna_attributes')),S=sByName.get('Attribute');
    const n=store.int('dna_attributes_num');
    if(!b||!S||n<0||n>1024||n*S.size>b.len)return [];
    const out=[];
    for(let i=0;i<n;i++){
      const at=new V(S,b.data+i*S.size),nameB=block(at.p('name'));
      const name=nameB?cstr(nameB.data,nameB.len):'';
      const row=view(at.p('data'));
      if(!row)continue;
      out.push({name,type:at.int('data_type'),domain:at.int('domain'),data:row.p('data'),single:row.s.name==='AttributeSingle'||!!row.int('is_single')});
    }
    return out;
  }
  function attributeValues(a,n,int=false){
    if(!a)return null;
    const get=int?rawI32:rawF32;
    if(!a.single)return get(a.data,n);
    const b=block(a.data);if(!b||b.len<4)return null;
    const width=Math.min(b.len>>2,n),one=get(a.data,width);
    const values=int?new Int32Array(n):new Float32Array(n);
    for(let i=0;i<n;i++)values[i]=one[i%width];
    return values;
  }
  // ---- meshes ----
  function readMesh(me) { return scoped(me.group,()=>readMeshScoped(me)); }
  function readMeshScoped(me) {
    const nv = me.int('verts_num') ?? me.int('totvert');
    const nf = me.int('faces_num') ?? me.int('totpoly');
    const nc = me.int('corners_num') ?? me.int('totloop');
    const vL = layers(me.sub('vert_data') || me.sub('vdata'));
    const lL = layers(me.sub('corner_data') || me.sub('ldata'));
    const fL = layers(me.sub('face_data') || me.sub('pdata'));
    const attrs=modernAttributes(me);
    let pos = null, faceOff = null, corner = null, matIdx = null;
    const pl = vL.find(l => l.name === 'position');
    if (attrs.length)pos=attributeValues(attrs.find(a=>a.name==='position'),nv*3);
    if (!pos&&pl) pos = rawF32(pl.data, nv * 3);
    else { const mv = vL.find(l => l.type === 0); if (mv) { const s = sByName.get('MVert'), b = block(mv.data); pos = new Float32Array(nv * 3); const co = s.fields.get('co').off; for (let i = 0; i < nv; i++) for (let k = 0; k < 3; k++) pos[i * 3 + k] = f32(b.data + i * s.size + co + k * 4); } }
    const fo = me.p('face_offset_indices') || me.p('poly_offset_indices');
    if (fo) faceOff = rawI32(fo, nf + 1);
    const cv = lL.find(l => l.name === '.corner_vert');
    if (cv) corner = rawI32(cv.data, nc);
    if(!corner)corner=attributeValues(attrs.find(a=>a.name==='.corner_vert'),nc,true);
    if (!faceOff || !corner) { // legacy MPoly/MLoop
      const mp = fL.find(l => l.type === 25), ml = lL.find(l => l.type === 26);
      if (mp && ml) {
        const sp = sByName.get('MPoly'), bp = block(mp.data), sl = sByName.get('MLoop'), bl = block(ml.data);
        faceOff = new Int32Array(nf + 1); matIdx = new Int32Array(nf);
        for (let i = 0; i < nf; i++) { const v = new V(sp, bp.data + i * sp.size); faceOff[i] = v.int('loopstart'); matIdx[i] = v.int('mat_nr'); }
        faceOff[nf] = nc; corner = new Int32Array(nc);
        const vo = sl.fields.get('v').off; for (let i = 0; i < nc; i++) corner[i] = i32(bl.data + i * sl.size + vo);
      }
    }
    if(!matIdx)matIdx=attributeValues(attrs.find(a=>a.name==='material_index'),nf,true);
    if (!matIdx) { const mi = fL.find(l => l.name === 'material_index'); if (mi) matIdx = rawI32(mi.data, nf); }
    let sharp = null; const sf = fL.find(l => l.name === 'sharp_face');
    if (sf) { const b = block(sf.data); if (b) sharp = u8.subarray(b.data, b.data + Math.min(nf, b.len)); }
    // UVs: active (or first) float2 corner layer that isn't internal
    let uv = null, uvName = '';
    const uvLayers = new Map();
    const uvs = lL.filter(l => l.type === 49 && !l.name.startsWith('.'));
    const legacy = lL.filter(l => l.type === 16);
    if (uvs.length) {
      for(const layer of uvs)uvLayers.set(layer.name,rawF32(layer.data,nc*2));
      uvName=uvs[Math.max(0,Math.min(uvs.length-1,uvs[0].v.int('active_rnd')||0))].name;
      uv=uvLayers.get(uvName);
    }
    else if(attrs.length){
      for(const layer of attrs.filter(a=>a.domain===3&&a.type===6&&!a.name.startsWith('.')))uvLayers.set(layer.name,attributeValues(layer,nc*2));
      const saved=block(me.p('default_uv_map_attribute'));
      const preferred=saved?cstr(saved.data,saved.len):'';
      // The render UV, not the first layer or the editing layer, feeds an unlinked Image Texture.
      uvName=uvLayers.has(preferred)?preferred:uvLayers.keys().next().value||'';
      uv=uvLayers.get(uvName)||null;
    }
    else if (legacy.length) { const s = sByName.get('MLoopUV'), b = block(legacy[0].data); uv = new Float32Array(nc * 2); const o = s.fields.get('uv').off; for (let i = 0; i < nc; i++) { uv[i * 2] = f32(b.data + i * s.size + o); uv[i * 2 + 1] = f32(b.data + i * s.size + o + 4); } }
    const mats = rawPtrs(me.p('mat'), me.int('totcol') || 0);
    const blend=attrs.find(a=>a.name==='Color.001'&&a.domain===0);
    const blendValues=blend?attributeValues(blend,nv*4):null;
    return { name: me.name, nv, nf, nc, pos, faceOff, corner, matIdx, uv, uvName, uvLayers, blendValues, mats, sharp };
  }

  // Apply the relative key values stored in the scene without executing its
  // animation drivers. Missing keys remain at the base geometry.
  function applySavedShapes(me,positions){
    const key=view(me.p('key'));if(!key||!positions||key.int('type')!==1)return 0;
    return scoped(key.group,()=>{
      const rows=list(key.sub('block'),'KeyBlock'),nv=positions.length/3;let count=0,weights=null;
      for(let j=1;j<rows.length;j++){
        const row=rows[j],w=row.float('curval');
        if((row.int('flag')&1)||!Number.isFinite(w)||Math.abs(w)<1e-5||Math.abs(w)>4||row.int('totelem')!==nv)continue;
        const basis=rows[row.int('relative')],base=basis&&rawF32(basis.p('data'),nv*3),target=rawF32(row.p('data'),nv*3);
        const name=row.str('vgroup');
        const influence=name?vertexGroupWeights(weights??=readWeights(me,nv),name,nv):null;
        if(applyRelativeShape(positions,base,target,w,{weights:influence}))count++;
      }
      return count;
    });
  }
  function readMorphs(me,nv){
    const key=view(me.p('key'));if(!key)return [];
    return scoped(key.group,()=>{
      const names=new Map([
        ['facs_cbs_EyeBlinkLeft_div2','Ranni Blink Left'],['facs_cbs_EyeBlinkRight_div2','Ranni Blink Right'],
        ['facs_bs_MouthSmileLeft_div2','Ranni Smile Left'],['facs_bs_MouthSmileRight_div2','Ranni Smile Right'],
        ['facs_bs_MouthFrownLeft_div2','Ranni Frown Left'],['facs_bs_MouthFrownRight_div2','Ranni Frown Right'],
        ['facs_BrowDownLeft','Ranni Brow Down Left'],['facs_BrowDownRight','Ranni Brow Down Right'],
        ['facs_cbs_JawOpen_div2','Ranni Jaw Open'],['Eye Close','Ghost Blink'],['Smile 1','Ghost Smile'],['Mouth Open 1','Ghost Jaw Open'],['Frow 1','Ghost Frown'],['Shaft Forward','Ranni Shape Forward'],['Shaft Back','Ranni Shape Back'],['Dick Detail 1','Ranni Shape Variant 1'],['Dick Detail 2','Ranni Shape Variant 2'],['Dick Detail 3','Ranni Shape Variant 3']]);
      const rows=list(key.sub('block'),'KeyBlock'),result=[];
      for(const row of rows){const name=names.get(row.str('name'));if(!name||row.int('totelem')!==nv)continue;
        const basis=rows[row.int('relative')],base=basis&&rawF32(basis.p('data'),nv*3),target=rawF32(row.p('data'),nv*3);
        if(!base||!target||base.length!==nv*3||target.length!==base.length)continue;
        const delta=new Float32Array(base.length);let nonzero=false;
        for(let i=0;i<base.length;i++){delta[i]=target[i]-base[i];if(Math.abs(delta[i])>1e-7)nonzero=true;}
        if(nonzero&&delta.every(Number.isFinite))result.push({name,delta});
      }
      return result;
    });
  }
  // ---- materials / images ----
  const images = new Map();
  function readImage(pt) {
    if (!pt) return null; if (images.has(pt)) return images.get(pt);
    const im = view(pt); if (!im) return null;return scoped(im.group,()=>readImageScoped(im,pt));}
  function readImageScoped(im,pt) {
    let packed = null;const tiles=new Map();
    const pf = viewAs(im.p('packedfile'), 'PackedFile');
    if (pf) packed = bytes(pf.p('data'));
    else { // 3.0+: packedfiles ListBase of ImagePackedFile
      const ipf = list(im.sub('packedfiles'), 'ImagePackedFile');
      for(const part of ipf){
        const data=viewAs(part.p('packedfile'),'PackedFile');
        if(!data)continue;
        const payload=bytes(data.p('data'));
        if(!packed)packed=payload;
        const number=part.int('tile_number')||Number(part.str('filepath').match(/1\d{3}(?=\.[^.]+$)/)?.[0]);
        if(number>=1001)tiles.set(number,payload);
      }
    }
    const r = { name: im.name, path: im.str('filepath') || im.str('name'), source: im.int('source'), packed, tiles };
    images.set(pt, r); return r;
  }
  function readMaterial(pt) {
    const m = view(pt); if (!m) return null;return scoped(m.group,()=>readMaterialScoped(m));}
  function readMaterialScoped(m) {
    const out = { name: m.name, color: [m.float('r') ?? 0.8, m.float('g') ?? 0.8, m.float('b') ?? 0.8], alpha: m.float('a') ?? 1, rough: m.float('roughness'), metal: m.float('metallic'), tex: [] };
    const nt = view(m.p('nodetree'));
    if (nt) {
      const nodes = list(nt.sub('nodes'), 'bNode');
      const links = list(nt.sub('links'), 'bNodeLink');
      const nodeOf = pt2 => { const b = block(pt2); return b ? new V('bNode', b.data) : null; };
      const sockName = pt2 => { const b = block(pt2); return b ? new V('bNodeSocket', b.data).str('name') : ''; };
      const outLinks = n => links.filter(l => nodeOf(l.p('fromnode'))?.o === n.o);
      const inputs = (n) => list(n.sub('inputs'),'bNodeSocket');
      const principled=nodes.find(n=>n.str('idname')==='ShaderNodeBsdfPrincipled');
      if(principled){
        const defaults=out.principled={};
        for(const socket of inputs(principled)){
          const label=socket.str('name'),value=view(socket.p('default_value'));
          if(!value)continue;
          if(['Alpha','Roughness','Metallic','Emission Strength','Transmission Weight'].includes(label)&&value.s.name==='bNodeSocketValueFloat')defaults[label]=value.float('value');
          if(['Base Color','Emission Color'].includes(label)&&value.s.name==='bNodeSocketValueRGBA')defaults[label]=value.floats('value');
        }
      }
      for (const n of nodes) {
        if (n.str('idname') !== 'ShaderNodeTexImage') continue;
        const img = readImage(n.p('id')); if (!img) continue;
        const uvLink=links.find(l=>nodeOf(l.p('tonode'))?.o===n.o&&sockName(l.p('tosock'))==='Vector');
        const uvNode=uvLink&&nodeOf(uvLink.p('fromnode'));
        const uvName=uvNode?.str('idname')==='ShaderNodeUVMap'?viewAs(uvNode.p('storage'),'NodeShaderUVMap')?.str('uv_map')||'':'';
        const roles=new Map(), visited=new Set();
        const frontier=[{n,viaNormal:false,viaBump:false,source:'',hops:0}];
        while(frontier.length){
          const f=frontier.shift();if(f.hops>=10)continue;
          for(const l of outLinks(f.n)){
            const to=nodeOf(l.p('tonode'));if(!to)continue;
            const id=to.str('idname'),sn=sockName(l.p('tosock')),source=f.source||sockName(l.p('fromsock'));
            const normal=f.viaNormal||id==='ShaderNodeNormalMap',bump=f.viaBump||id==='ShaderNodeBump';
            const key=[to.o,sn,source,normal,bump].join('|');if(visited.has(key))continue;visited.add(key);
            let role='';
            if(id==='ShaderNodeBsdfPrincipled'){
              if(/^base color$|^color$/i.test(sn))role='map';
              else if(sn==='Normal'||sn==='Coat Normal')role=normal?'normalMap':bump?'bumpMap':'other:'+sn;
              else if(sn==='Roughness')role='roughnessMap';
              else if(sn==='Metallic')role='metalnessMap';
              else if(sn==='Alpha')role='alphaMap';
              else if(sn==='Emission Color')role='emissiveMap';
            }else if(id==='ShaderNodeGroup'&&/DAZ Transparent/i.test(to.str('name'))&&sn==='Fac')role='alphaMap';
            else if(id==='ShaderNodeOutputMaterial'&&sn==='Displacement')role='displacement';
            else frontier.push({n:to,viaNormal:normal,viaBump:bump,source,hops:f.hops+1});
            if(role&&!roles.has(role))roles.set(role,source);
          }
        }
        const preference=['map','alphaMap','normalMap','bumpMap','roughnessMap','metalnessMap','emissiveMap','displacement'];
        const role=preference.find(r=>roles.has(r))||'';
        out.tex.push({ role, roles:[...roles.keys()], alphaSource:roles.get('alphaMap')||'', img, node:n.str('name'), uvName });
      }
    }
    return out;
  }

  // In the compact viewer subset, unsupported modifier payloads may break the
  // linked-list chain. Mask blocks are retained in their original object scope.
  function savedHardMasks(ob){
    const direct=list(ob.sub('modifiers')).filter(md=>md.s.name==='MaskModifierData');
    const seen=new Set(direct.map(md=>md.o));
    if(modern)for(const b of scopedPtrs.get(ob.group)?.values()||[]){
      if(structs[b.sdna]?.name!=='MaskModifierData'||seen.has(b.data))continue;
      direct.push(new V(structs[b.sdna],b.data,b.group));seen.add(b.data);
    }
    return direct.filter(md=>md.int('mode')===0).map(md=>({enabled:!!(md.sub('modifier')?.int('mode')&1),name:md.sub('modifier')?.str('name')||'',group:md.str('vgroup'),threshold:md.float('threshold')||0,invert:!!(md.int('flag')&1),smooth:!!(md.int('flag')&2)}));
  }
  // ---- objects ----
  const objectsRestrict = new Map();
  const objects = ofCode('OB').map(ob => scoped(ob.group,()=>{
    objectsRestrict.set(ob.o, ob.int('restrictflag') || 0);
    let mat = ob.floats('object_to_world') || ob.floats('obmat');
    const allHardMasks=savedHardMasks(ob);
    return {
      name: ob.name, type: ob.int('type'), data: ob.p('data'), parent: ob.p('parent'), self: ob.o,
      matrix: mat, loc: ob.floats('loc'), rot: ob.floats('rot'), quat: ob.floats('quat'), size: ob.floats('scale') || ob.floats('size'),
      rotmode: ob.int('rotmode'), parentinv: ob.floats('parentinv'), parentType:ob.int('partype'), parentBone:ob.str('parsubstr'), old:ob.old, hidden: !!((ob.int('visibility_flag') || 0) & 1),
      matbits: ob.p('matbits') ? bytes(ob.p('matbits')) : null, obmats: rawPtrs(ob.p('mat'), ob.int('totcol') || 0),
      hardMasks:allHardMasks.filter(m=>m.enabled),allHardMasks,
      modifiers: list(ob.sub('modifiers')).map(md => { const base = md.sub('modifier'); return { type: base ? base.int('type') : -1, name: base ? base.str('name') : '', v: md }; })
    };
  }));
  // ---- render visibility from the scene's collections & view layer ----
  function visibleObjects() {
    const sc = ofCode('SC')[0];
    if (!sc || !sc.p('master_collection')) return null;
    const lcFlags = new Map();
    const vl = list(sc.sub('view_layers'), 'ViewLayer')[0];
    const walkLC = lc => { lcFlags.set(lc.p('collection'), lc.int('flag')); for (const ch of list(lc.sub('layer_collections'), 'LayerCollection')) walkLC(ch); };
    if (vl) for (const lc of list(vl.sub('layer_collections'), 'LayerCollection')) walkLC(lc);
    const vis = new Set(), seen = new Set();
    const walk = (cp, isRoot) => {
      if (!cp || seen.has(cp)) return; seen.add(cp);
      const c = view(cp); if (!c) return;
      if (!isRoot) { if ((c.int('flag') & 8) || ((lcFlags.get(cp) || 0) & 16)) return; }   // hidden from render / excluded
      for (const co of list(c.sub('gobject'), 'CollectionObject')) { const b = block(co.p('ob')); if (b) vis.add(b.data); }
      for (const ch of list(c.sub('children'), 'CollectionChild')) walk(ch.p('collection'), false);
    };
    walk(sc.p('master_collection'), true);
    return vis;
  }
  const visSet = visibleObjects();
  for (const o of objects) o.renders = (!visSet || visSet.has(o.self)) && !(((objectsRestrict.get(o.self)) || 0) & 4);
  // ---- armatures & skin weights ----
  function readArmature(dataPtr) {
    const arm = view(dataPtr); if (!arm) return null;return scoped(arm.group,()=>readArmatureScoped(arm));}
  function readArmatureScoped(arm) {
    const bones = [];
    const walk = (lb, parent) => {
      for (const b of list(lb, 'Bone')) {
        const i = bones.length;
        bones.push({ name: b.str('name'), parent, mat: b.floats('arm_mat'), head: b.floats('arm_head'), tail: b.floats('arm_tail') });
        walk(b.sub('childbase'), i);
      }
    };
    walk(arm.sub('bonebase'), -1);
    return { name: arm.name, bones };
  }
  function readWeights(meshView, nv) { return scoped(meshView.group,()=>readWeightsScoped(meshView,nv)); }
  function readWeightsScoped(meshView, nv) {
    const names = list(meshView.sub('vertex_group_names'), 'bDeformGroup').map(g => g.str('name'));
    let b = block(meshView.p('dvert'));
    if (!b) { const dl = layers(meshView.sub('vert_data') || meshView.sub('vdata')).find(l => l.type === 2); if (dl) b = block(dl.data); }
    if (!b || !names.length) return null;
    const S = sByName.get('MDeformVert'), dwO = S.fields.get('dw').off, twO = S.fields.get('totweight').off;
    const W = sByName.get('MDeformWeight'), nrO = W.fields.get('def_nr').off, wO = W.fields.get('weight').off;
    const per = new Array(nv);
    for (let i = 0; i < nv && (i + 1) * S.size <= b.len; i++) {
      const o = b.data + i * S.size, n = i32(o + twO), wb = block(ptr(o + dwO));
      const l = [];
      if (wb) for (let k = 0; k < n && (k + 1) * W.size <= wb.len; k++) {
        const wo = wb.data + k * W.size, w = f32(wo + wO);
        if (w > 0) l.push(i32(wo + nrO), w);
      }
      per[i] = l;
    }
    return { names, per };
  }
  // Collapse Mesh Deform cage influences into the armature's vertex groups.
  function cageWeights(md,nv,cage){
    const offsets=block(md.p('bindoffsets')),inf=block(md.p('bindinfluences'));
    const count=md.int('totinfluence'),nc=md.int('totcagevert');
    if(!cage||!offsets||!inf||md.int('totvert')!==nv||offsets.len<(nv+1)*4||
       !count||inf.len<count*8||!cage.per.length||nc%cage.per.length)return null;
    const per=[];
    for(let i=0;i<nv;i++){
      const start=i32(offsets.data+i*4),end=i32(offsets.data+i*4+4);
      if(start<0||end<start||end>count)return null;
      const sums=new Map(),row=[];
      for(let j=start;j<end;j++){
        const at=inf.data+j*8,v=i32(at),weight=f32(at+4);
        if(v<0||v>=nc||!(weight>0))continue;
        // Solidify repeats the original cage's vertex groups on its second shell.
        const groups=cage.per[v%cage.per.length];
        for(let k=0;k<groups.length;k+=2){
          const g=groups[k];sums.set(g,(sums.get(g)||0)+groups[k+1]*weight);
        }
      }
      for(const [g,w] of sums)row.push(g,w);
      per.push(row);
    }
    return {names:cage.names,per};
  }
  return { cageWeights, readArmature, readWeights, readMorphs, applySavedShapes, version: ver, ptrSize: P, objects, readMesh, readMaterial, readImage, view, viewAs, block, sByName, blocks };
}
