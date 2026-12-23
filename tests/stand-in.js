// A stand-in program that can be started like the real one: the script itself, or on Windows a .cmd beside a copy of it.
const fs = require('node:fs'); const path = require('node:path');
module.exports = (name, dir) => {
  const file = path.join(__dirname, name); if (process.platform !== 'win32') return file;
  fs.mkdirSync(dir, { recursive: true }); fs.copyFileSync(file, path.join(dir, name));
  const shim = path.join(dir, `${path.basename(name, '.js')}.cmd`); fs.writeFileSync(shim, `@node "%~dp0\\${name}" %*\r\n`); return shim;
};
