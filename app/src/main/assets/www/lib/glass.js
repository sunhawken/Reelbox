// Glass enclosure (GlassForge-style): a pane, curved screen or 3-sided booth in front of the model with
// refraction + reflection, condensation fog that slowly returns, touch-wipe (finger or the model's hands),
// running water drips that clear trails, and impact shatter into falling shards that settle on the floor.
import * as THREE from 'three';
const V = THREE.Vector3;
const N = 512, NN = 256;

export class Glass {
  constructor(scene) {
    this.scene = scene; this.group = new THREE.Group(); this.group.name = 'glass'; scene.add(this.group);
    this.group.visible = false;
    // fog canvas: white = fogged, black = clear (used as roughness + condensation alpha)
    this.fc = document.createElement('canvas'); this.fc.width = this.fc.height = N; this.fx = this.fc.getContext('2d');
    this.fx.fillStyle = '#000'; this.fx.fillRect(0, 0, N, N);
    this.fogTex = new THREE.CanvasTexture(this.fc); this.fogTex.colorSpace = THREE.NoColorSpace;
    // droplet normal canvas
    this.nc = document.createElement('canvas'); this.nc.width = this.nc.height = NN; this.nx = this.nc.getContext('2d');
    this.nTex = new THREE.CanvasTexture(this.nc); this.nTex.colorSpace = THREE.NoColorSpace;
    this.sprite = this.makeSprite();
    this.glassMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff, metalness: 0, roughness: 0.55, roughnessMap: this.fogTex, transmission: 1, thickness: 0.012, ior: 1.5,
      clearcoat: 1, clearcoatRoughness: 0.03, clearcoatNormalMap: this.nTex, clearcoatNormalScale: new THREE.Vector2(1.2, 1.2),
      side: THREE.DoubleSide, envMapIntensity: 1, specularIntensity: 1,
    });
    this.mistMat = new THREE.MeshBasicMaterial({ color: 0xf2f6fa, transparent: true, opacity: 0.32, alphaMap: this.fogTex, depthWrite: false, side: THREE.DoubleSide });
    this.plainMat = new THREE.MeshPhysicalMaterial({ color: 0xdfeef5, metalness: 0, roughness: 0.05, transparent: true, opacity: 0.28, side: THREE.DoubleSide, clearcoat: 1, depthWrite: false });
    this.frameMat = new THREE.MeshStandardMaterial({ color: 0x9aa3ad, metalness: 0.9, roughness: 0.25 });
    this.panes = []; this.drops = []; this.beads = []; this.shards = null; this.key = ''; this.fogLevel = 0; this.t = 0;
  }
  makeSprite() {
    const S = 32, c = document.createElement('canvas'); c.width = c.height = S; const x = c.getContext('2d'), im = x.createImageData(S, S), d = im.data;
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const u = (i + 0.5) / S * 2 - 1, v = (j + 0.5) / S * 2 - 1, q = u * u + v * v, o = (j * S + i) * 4;
      if (q >= 1) { d[o + 3] = 0; continue; }
      const nz = Math.sqrt(1 - q); d[o] = 128 + u * 120; d[o + 1] = 128 - v * 120; d[o + 2] = 128 + nz * 127; d[o + 3] = 255 * Math.min(1, (1 - q) * 4);
    }
    x.putImageData(im, 0, 0); return c;
  }
  /** cfg: {on, shape, dist, width, height, tint, tintAmt, refract, refl, fog, refog, wipe, wipeR, hands, drips, dripDensity, dripSize, dripSpeed, frame}; place: {center:V, fwd:V, H} */
  build(cfg, place) {
    const key = [cfg.shape, cfg.dist, cfg.width, cfg.height, cfg.frame, place.center.x.toFixed(3), place.center.z.toFixed(3), place.H.toFixed(3), place.fwd.x.toFixed(2), place.fwd.z.toFixed(2)].join('|');
    if (key === this.key) return;
    this.key = key; this.clearShards();
    for (const o of [...this.group.children]) { this.group.remove(o); o.geometry && o.geometry.dispose(); }
    this.panes = [];
    const H = place.H, w = cfg.width * H, h = cfg.height * H, d = cfg.dist * H;
    const f = new V(place.fwd.x, 0, place.fwd.z); if (f.lengthSq() < 1e-6) f.set(0, 0, 1); f.normalize();
    const yaw = Math.atan2(f.x, f.z), base = new V(place.center.x, 0, place.center.z);
    const add = (geo, pos, ry) => {
      const g = new THREE.Group(); g.position.copy(pos); g.rotation.y = ry;
      const m = new THREE.Mesh(geo, this.glassMat); m.renderOrder = 2; g.add(m);
      const mist = new THREE.Mesh(geo, this.mistMat); mist.renderOrder = 3; mist.position.z = 0.0005 * H; g.add(mist);
      m.userData.glass = true; this.group.add(g); this.panes.push({ g, m, mist, geo, w: geo.parameters.width || w, h });
      return g;
    };
    if (cfg.shape === 'curved') {
      const R = Math.max(d, 0.25 * H), arc = Math.min(Math.PI * 0.95, w / R);
      const geo = new THREE.CylinderGeometry(R, R, h, 48, 1, true, -arc / 2, arc);
      geo.translate(0, h / 2, 0);
      const g = add(geo, base, yaw); g.children.forEach(c => c.material.side = THREE.DoubleSide);
      this.panes[0].curved = { R, arc };
    } else {
      const geo = new THREE.PlaneGeometry(w, h); geo.translate(0, h / 2, 0);
      add(geo, base.clone().addScaledVector(f, d), yaw);
      if (cfg.shape === 'booth') {
        const side = new THREE.PlaneGeometry(2 * d, h); side.translate(0, h / 2, 0);
        const r = new V(f.z, 0, -f.x);
        add(side, base.clone().addScaledVector(r, w / 2), yaw + Math.PI / 2);
        add(side.clone(), base.clone().addScaledVector(r, -w / 2), yaw - Math.PI / 2);
      }
    }
    if (cfg.frame) for (const p of this.panes) {
      const pw = p.w, t = 0.012 * H;
      for (const [sx, sy, px, py] of [[pw + t, t, 0, h], [pw + t, t, 0, 0], [t, h, -pw / 2, h / 2], [t, h, pw / 2, h / 2]]) {
        if (p.curved) continue;
        const b = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, t), this.frameMat); b.position.set(px, py, 0); p.g.add(b);
      }
    }
    this.H = H; this.f = f;
  }
  apply(cfg) {
    const g = this.glassMat, tint = new THREE.Color(cfg.tint);
    g.color.set(0xffffff).lerp(tint, cfg.tintAmt); g.attenuationColor = tint; g.attenuationDistance = cfg.tintAmt > 0.01 ? 0.4 / cfg.tintAmt : Infinity;
    g.transmission = cfg.refract > 0 ? 1 : 0; g.ior = 1 + 0.5 * Math.max(0.02, cfg.refract); g.thickness = (this.H || 1.7) * 0.02 * cfg.refract;
    g.envMapIntensity = cfg.refl * 1.6; g.clearcoat = cfg.refl; g.specularIntensity = 0.4 + cfg.refl * 0.6;
    if (!cfg.refract) { g.transparent = true; g.opacity = 0.25; g.depthWrite = false; } else { g.transparent = false; g.opacity = 1; g.depthWrite = true; }
    g.needsUpdate = true;
  }
  /** uv on pane from a world point, or null */
  uvAt(p, wp) {
    const l = p.m.worldToLocal(wp.clone());
    if (p.curved) {
      const a = Math.atan2(l.x, l.z), r = Math.hypot(l.x, l.z);
      return { u: a / p.curved.arc + 0.5, v: l.y / p.h, d: Math.abs(r - p.curved.R) };
    }
    return { u: l.x / p.w + 0.5, v: l.y / p.h, d: Math.abs(l.z) };
  }
  wipeAt(u, v, r) {
    if (u < -0.1 || u > 1.1 || v < -0.1 || v > 1.1) return;
    const x = this.fx, px = u * N, py = (1 - v) * N, R = Math.max(4, r * N);
    const gr = x.createRadialGradient(px, py, R * 0.35, px, py, R);
    gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    x.globalCompositeOperation = 'source-over'; x.fillStyle = gr; x.beginPath(); x.arc(px, py, R, 0, 7); x.fill();
    this.dirty = true;
    // wiping leaves a few beads along the edge
    if (Math.random() < 0.3) this.beads.push({ u: u + (Math.random() - 0.5) * r * 2, v: v + (Math.random() - 0.5) * r * 2, s: 0.4 + Math.random() * 0.6 });
    if (this.beads.length > 220) this.beads.splice(0, this.beads.length - 220);
  }
  /** pointer wipe from a raycaster */
  wipeRay(ray, cfg) {
    const hits = ray.intersectObjects(this.panes.map(p => p.m), false);
    if (!hits.length) return false;
    const p = this.panes.find(q => q.m === hits[0].object); const uv = hits[0].uv;
    if (p && uv) this.wipeAt(uv.x, uv.y, cfg.wipeR * this.H / p.h);
    return true;
  }
  shatter(cfg, point) {
    if (this.shards || !this.panes.length) return;
    const H = this.H, list = [];
    const src = this.panes[0];
    const impact = point || new V(0, src.h * 0.55, 0).applyMatrix4(src.m.matrixWorld);
    const mat = this.plainMat;
    for (const p of this.panes) {
      if (p.curved) { p.g.visible = false; continue; }
      p.g.updateMatrixWorld(true);
      const loc = p.m.worldToLocal(impact.clone()); const cx = Math.max(-p.w / 2, Math.min(p.w / 2, loc.x)), cy = Math.max(0, Math.min(p.h, loc.y));
      const rays = 14 + Math.floor(Math.random() * 5), rings = 5, maxR = Math.hypot(p.w, p.h);
      const ang = []; for (let i = 0; i < rays; i++) ang.push((i + Math.random() * 0.6) / rays * Math.PI * 2);
      const rad = [0]; for (let k = 1; k <= rings; k++) rad.push(maxR * Math.pow(k / rings, 1.7) * (0.85 + Math.random() * 0.3));
      const clip = (x, y) => [Math.max(-p.w / 2, Math.min(p.w / 2, x)), Math.max(0, Math.min(p.h, y))];
      for (let k = 0; k < rings; k++) for (let i = 0; i < rays; i++) {
        const a0 = ang[i], a1 = ang[(i + 1) % rays] + (i + 1 === rays ? Math.PI * 2 : 0);
        const pts = [[a0, rad[k]], [a1, rad[k]], [a1, rad[k + 1]], [a0, rad[k + 1]]].map(([a, r]) => clip(cx + Math.cos(a) * r, cy + Math.sin(a) * r));
        const area = Math.abs((pts[2][0] - pts[0][0]) * (pts[3][1] - pts[1][1]) - (pts[3][0] - pts[1][0]) * (pts[2][1] - pts[0][1])) / 2;
        if (area < 1e-6 * H * H) continue;
        const c = pts.reduce((s, q) => [s[0] + q[0] / 4, s[1] + q[1] / 4], [0, 0]);
        const shape = new THREE.Shape(pts.map(q => new THREE.Vector2(q[0] - c[0], q[1] - c[1])));
        const geo = new THREE.ShapeGeometry(shape);
        const m = new THREE.Mesh(geo, mat); m.castShadow = true;
        const wpos = new V(c[0], c[1], 0).applyMatrix4(p.m.matrixWorld);
        m.position.copy(wpos); m.quaternion.copy(p.g.quaternion);
        const out = wpos.clone().sub(impact); out.y = Math.max(out.y, 0); const dist = out.length();
        const nrm = new V(0, 0, 1).applyQuaternion(p.g.quaternion);
        const v = out.normalize().multiplyScalar((0.6 + Math.random() * 0.8) * H * 0.6 / (1 + dist / H * 3)).addScaledVector(nrm, (Math.random() * 0.8 + 0.2) * H * 0.5 / (1 + dist / H * 2));
        const sz = Math.sqrt(area);
        this.scene.add(m);
        list.push({ m, v, w: new V((Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12, (Math.random() - 0.5) * 12), r: sz * 0.5, rest: false, t: Math.random() * 0.12 * (dist / H) });
      }
      p.g.visible = false;
    }
    this.shards = list;
  }
  clearShards() {
    if (!this.shards) return;
    for (const s of this.shards) { this.scene.remove(s.m); s.m.geometry.dispose(); }
    this.shards = null; for (const p of this.panes) p.g.visible = true;
  }
  step(dt, cfg, ctx) {
    this.group.visible = !!cfg.on;
    if (!cfg.on) { if (this.shards) this.clearShards(); return; }
    this.t += dt;
    // shards
    if (this.shards) {
      const g = -9.8 * this.H / 1.7, floorY = ctx.floorY || 0;
      for (const s of this.shards) {
        if (s.rest) continue;
        if (s.t > 0) { s.t -= dt; continue; }
        s.v.y += g * dt; s.m.position.addScaledVector(s.v, dt);
        const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(s.w.x * dt, s.w.y * dt, s.w.z * dt)); s.m.quaternion.premultiply(q);
        if (s.m.position.y < floorY + 0.002 * this.H) {
          s.m.position.y = floorY + 0.002 * this.H; s.v.y *= -0.22; s.v.x *= 0.55; s.v.z *= 0.55; s.w.multiplyScalar(0.45);
          // lie flat as it settles
          const flat = new THREE.Quaternion().setFromEuler(new THREE.Euler(-Math.PI / 2, s.m.rotation.y, 0));
          s.m.quaternion.slerp(flat, 0.35);
          if (Math.abs(s.v.y) < 0.05 * this.H && s.v.length() < 0.08 * this.H) { s.rest = true; s.m.quaternion.copy(flat); s.m.position.y = floorY + 0.001 * this.H * (1 + Math.random()); }
        }
      }
      return;
    }
    const x = this.fx;
    // condensation creeps back toward the target level
    const target = cfg.fog;
    if (target > 0.001) {
      const a = Math.min(1, dt / Math.max(0.5, cfg.refog)) * 1.4;
      const lv = Math.round(255 * target);
      x.globalCompositeOperation = 'lighten'; x.globalAlpha = a; x.fillStyle = `rgb(${lv},${lv},${lv})`; x.fillRect(0, 0, N, N);
      x.globalCompositeOperation = 'darken'; x.globalAlpha = 1; x.fillRect(0, 0, N, N);
      x.globalCompositeOperation = 'source-over'; this.dirty = true;
    } else if (this.fogLevel > 0) { x.globalAlpha = 1; x.fillStyle = '#000'; x.fillRect(0, 0, N, N); this.dirty = true; }
    this.fogLevel = target;
    // hands wipe the glass when they touch it
    if (cfg.hands && ctx.hands) for (const hp of ctx.hands) for (const p of this.panes) {
      const uv = this.uvAt(p, hp); if (uv.d < 0.035 * this.H && uv.u > 0 && uv.u < 1 && uv.v > 0 && uv.v < 1) this.wipeAt(uv.u, uv.v, cfg.wipeR * this.H / p.h * 0.8);
    }
    // drips
    if (cfg.drips) {
      const rate = cfg.dripDensity * 3.5;
      if (Math.random() < rate * dt) this.drops.push({ u: Math.random(), v: 0.75 + Math.random() * 0.25, s: (0.5 + Math.random()) * (0.4 + cfg.dripSize), sp: 0, wob: Math.random() * 9 });
      if (Math.random() < rate * 3 * dt && this.beads.length < 260) this.beads.push({ u: Math.random(), v: Math.random(), s: 0.25 + Math.random() * 0.5 * (0.4 + cfg.dripSize) });
      for (const d of this.drops) {
        // stick-slip: drops pause, then run
        d.sp += (Math.random() < 0.04 ? -d.sp : (0.05 + d.s * 0.1) * cfg.dripSpeed) * dt * 6;
        d.sp = Math.max(0, Math.min(d.sp, 0.35 * cfg.dripSpeed + 0.05));
        const dv = d.sp * dt; d.v -= dv; d.u += Math.sin(this.t * 3 + d.wob) * dv * 0.08;
        // clear a trail through condensation
        if (target > 0.01) { const px = d.u * N, py = (1 - d.v) * N; x.fillStyle = 'rgba(0,0,0,0.9)'; x.beginPath(); x.ellipse(px, py, 2.2 * d.s + 1, 4 + dv * N, 0, 0, 7); x.fill(); this.dirty = true; }
        // drops swallow beads they pass
        for (let i = this.beads.length - 1; i >= 0; i--) { const b = this.beads[i]; if (Math.abs(b.u - d.u) < 0.01 * d.s && Math.abs(b.v - d.v) < 0.012) { this.beads.splice(i, 1); d.s = Math.min(2, d.s + 0.05); } }
      }
      this.drops = this.drops.filter(d => d.v > -0.05);
      if (this.drops.length > 40) this.drops.splice(0, this.drops.length - 40);
    } else if (this.drops.length || this.beads.length) { this.drops = []; this.beads = []; this.ndirty = true; }
    // droplet normals at ~30 Hz
    this.nT = (this.nT || 0) + dt;
    if (this.nT > 1 / 30 || this.ndirty) {
      this.nT = 0; this.ndirty = false;
      const n = this.nx; n.fillStyle = 'rgb(128,128,255)'; n.fillRect(0, 0, NN, NN);
      for (const b of this.beads) { const r = 2 + b.s * 3; n.drawImage(this.sprite, b.u * NN - r, (1 - b.v) * NN - r, 2 * r, 2 * r); }
      for (const d of this.drops) { const r = 2.5 + d.s * 3.5; n.drawImage(this.sprite, d.u * NN - r, (1 - d.v) * NN - r * 1.3, 2 * r, 2.6 * r); }
      this.nTex.needsUpdate = true;
    }
    if (this.dirty) { this.fogTex.needsUpdate = true; this.dirty = false; }
    this.mistMat.opacity = 0.18 + 0.3 * target;
    this.mistMat.visible = target > 0.005;
  }
  defog() { this.fx.globalAlpha = 1; this.fx.fillStyle = '#000'; this.fx.fillRect(0, 0, N, N); this.fogTex.needsUpdate = true; }
  fogAll(level) { const lv = Math.round(255 * level); this.fx.globalAlpha = 1; this.fx.fillStyle = `rgb(${lv},${lv},${lv})`; this.fx.fillRect(0, 0, N, N); this.fogTex.needsUpdate = true; }
}
