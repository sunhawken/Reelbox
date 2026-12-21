// Local conversion bridge. Blender runs as a separate process, never as code
// inside Electron, and never saves changes to the source .blend.
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { once } = require('node:events');

const LARGE_BLEND = 640 * 1024 * 1024;
function requiresConversion(name, size) { return /\.blend$/i.test(name) && size >= LARGE_BLEND; }
function findBlender(configured) {
  const exe = process.platform === 'win32' ? 'blender.exe' : 'blender';
  const candidates = [configured, process.env.REELBOX_BLENDER, ...String(process.env.PATH || '').split(path.delimiter).filter(Boolean).map(dir => path.join(dir, exe))];
  if (process.platform === 'win32') {
    for (const root of [process.env.ProgramFiles, process.env['ProgramFiles(x86)']].filter(Boolean)) {
      const base = path.join(root, 'Blender Foundation');
      try {
        for (const entry of fs.readdirSync(base).sort((a,b)=>b.localeCompare(a,undefined,{numeric:true})))
          candidates.push(path.join(base, entry, exe));
      } catch (_) {}
    }
  } else if (process.platform === 'darwin') candidates.push('/Applications/Blender.app/Contents/MacOS/Blender');
  return candidates.find(p => p && path.isAbsolute(p) && path.basename(p).toLowerCase() === exe && fs.existsSync(p)) || null;
}
async function convertBlend({ executable, source, destination, script, textureSize = 2048, scope = 'character', animations = false, expressions = true, frameStep = 4, progress = () => {} }) {
  if (!/\.blend$/i.test(source) || !fs.statSync(source).isFile()) throw new Error('Choose a local Blender .blend file.');
  if (![1024,2048,4096].includes(textureSize) || !['character','scene'].includes(scope) || ![1,2,4,8].includes(frameStep)) throw new Error('Invalid conversion options.');
  const args = ['-b','--factory-startup','--disable-autoexec',source,'--python-exit-code','1','--python',script,'--',destination,'--texture-size',String(textureSize),'--scope',scope];
  if (animations === true) args.push("--animations","--frame-step",String(frameStep));
  if (expressions === false) args.push("--no-expressions");
  const child = spawn(executable, args, { windowsHide: true, stdio: ['ignore','pipe','pipe'], shell: false });
  let tail = '', remainder = '';
  const read = chunk => {
    const lines = (remainder + chunk.toString()).split(/\r?\n/);
    remainder = lines.pop().slice(-4096);
    for (const line of lines) {
      tail = (tail + '\n' + line).slice(-8192);
      if (line.startsWith('REELBOX:')) progress(line.slice(8).trim());
      else if (line.includes('Extracting primitive:')) progress('Preparing meshes and materials…');
    }
  };
  child.stdout.on('data',read); child.stderr.on('data',read);
  const timer = setTimeout(()=>child.kill(), 30*60*1000);
  try {
    const [code] = await once(child,'close');
    if (code !== 0 || !fs.existsSync(destination) || fs.statSync(destination).size < 20) throw new Error('Blender conversion failed. '+(tail.split('\n').filter(x=>/Error|Traceback|Exception/i.test(x)).slice(-2).join(' ').slice(0,400) || 'Check Blender version, available RAM and disk space.'));
  } finally { clearTimeout(timer); }
  return destination;
}
module.exports = { LARGE_BLEND, requiresConversion, findBlender, convertBlend };
