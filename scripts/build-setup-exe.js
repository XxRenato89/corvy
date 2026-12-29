/**
 * Corvy — Compila mini-corvy/Setup-MiniCorvy.exe con Setup-MiniCorvy.ps1 adentro (compilador de C# que trae Windows).
 * Córrelo cada vez que cambie el .ps1.   Uso: node scripts/build-setup-exe.js [salida.exe]
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const DIR = path.join(__dirname, '..', 'mini-corvy');
const csc = path.join(process.env.SystemRoot || 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe');
const out = path.resolve(process.argv[2] || path.join(DIR, 'Setup-MiniCorvy.exe'));

if (!fs.existsSync(csc)) { console.error('No encontré csc.exe (.NET Framework 4).'); process.exit(1); }
execFileSync(csc, ['/nologo', '/target:exe', `/out:${out}`, `/resource:${path.join(DIR, 'Setup-MiniCorvy.ps1')},Setup-MiniCorvy.ps1`, path.join(DIR, 'setup-launcher.cs')], { stdio: 'inherit' });
if (!fs.readFileSync(out).includes(fs.readFileSync(path.join(DIR, 'Setup-MiniCorvy.ps1')))) { console.error('El .exe quedó sin el script adentro.'); process.exit(1); }
console.log(`OK ${out} (${fs.statSync(out).size} bytes)`);
