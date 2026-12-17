const { execSync } = require('child_process');
const { version } = require('./package.json');

try {
  execSync(`git rev-parse ${version}`, { stdio: 'ignore' });
  console.error(`Error: git tag ${version} already exists`);
  process.exit(1);
} catch {
  // Tag does not exist, continue
}

// The package is built and published from the tagged commit, not from local files
if (execSync('git status --porcelain').toString().trim()) {
  console.error('Error: there are uncommitted changes, commit them first');
  process.exit(1);
}

execSync(`git tag ${version}`, { stdio: 'inherit' });
execSync(`git push origin ${version}`, { stdio: 'inherit' });

// Pushed tag triggers .github/workflows/publish.yml, which publishes the package to npm
console.log(`Pushed tag ${version}, publishing on https://github.com/Agamnentzar/ag-psd/actions`);
