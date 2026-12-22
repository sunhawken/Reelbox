"""Generate an offline cache covering the entire assembled Quest viewer."""
import json
import re
import sys
from pathlib import Path

root = Path(sys.argv[1])
paths = sorted(
    "/" + p.relative_to(root).as_posix()
    for p in root.rglob("*")
    if p.is_file() and re.fullmatch(r"[a-zA-Z0-9_./-]+", p.relative_to(root).as_posix())
    and p.name not in {"sw.js", "start.html"}
)
paths += ["/", "/?quest=73"]
(root / "sw.js").write_text(
    "const files=" + json.dumps(paths, separators=(",", ":")) + ";\n"
    """const KEY='reelbox-quest-73';
self.oninstall=e=>e.waitUntil((async()=>{
  const cache=await caches.open(KEY);
  for(let i=0;i<files.length;i+=6)await cache.addAll(files.slice(i,i+6));
  await self.skipWaiting();
})());
self.onactivate=e=>e.waitUntil((async()=>{
  for(const key of await caches.keys())if(key!==KEY&&(key.startsWith('apk29q')||key.startsWith('reelbox-quest-')))await caches.delete(key);
  await self.clients.claim();
})());
self.onfetch=e=>{
  const u=new URL(e.request.url);
  if(e.request.method!=='GET'||u.origin!==location.origin||['/start.html','/sw.js','/discover'].includes(u.pathname))return;
  e.respondWith(caches.open(KEY).then(c=>c.match(e.request)).then(r=>r||fetch(e.request)));
};
"""
)
