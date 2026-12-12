const fs = require('fs');
const dir = '.';
const files = fs.readdirSync(dir).filter((f) => f.endsWith('.node'));
if (files.length === 0) {
  console.error('No .node file found after napi build');
  process.exit(1);
}
// napi-rs emits <name>-<triplet>.node; copy to index.node for require resolution
fs.copyFileSync(files[0], 'index.node');
console.log(`[copilot/native] copied ${files[0]} -> index.node`);
