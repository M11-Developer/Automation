const fs = require('node:fs');
const path = require('node:path');

let tempEntry;
try { tempEntry = require.resolve('temp'); }
catch { process.exit(0); }

const tempDirectory = path.dirname(path.dirname(tempEntry));
const packagePath = path.join(tempDirectory, 'package.json');
const sourcePath = tempEntry;
const tempPackage = JSON.parse(fs.readFileSync(packagePath, 'utf8'));
if (tempPackage.name !== 'temp' || tempPackage.version !== '0.9.4') {
  throw new Error(`M11 Automate expected electron-winstaller temp@0.9.4; found ${tempPackage.name}@${tempPackage.version}. Review its rimraf compatibility before packaging.`);
}

const source = fs.readFileSync(sourcePath, 'utf8');
const oldCall = 'rimraf(toDelete, { maxBusyTries: 6 }, rimrafCallback);';
const newCall = "rimraf(toDelete, { maxRetries: 6 }).then((removed) => rimrafCallback(removed ? null : new Error(`Could not remove ${toDelete}`)), rimrafCallback);";
const occurrences = source.split(oldCall).length - 1;
if (occurrences === 0 && source.includes(newCall)) process.exit(0);
if (occurrences !== 2) throw new Error('M11 Automate could not safely patch temp@0.9.4 async cleanup calls.');

fs.writeFileSync(sourcePath, source.replaceAll(oldCall, newCall));
console.log('Applied the rimraf Promise compatibility patch for electron-winstaller temp@0.9.4.');
