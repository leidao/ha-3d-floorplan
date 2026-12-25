import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  scanTextForPrivacyIssues,
  scanPathForPrivacyIssues,
  checkGitCommitIdentity
} from '../../skills/ha-3d-floorplan/scripts/privacy-check.mjs';
import { compileFloorplan } from '../../skills/ha-3d-floorplan/scripts/compile.mjs';
import { packHaDeployBundle } from '../../skills/ha-3d-floorplan/scripts/pack-ha-deploy.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, '../..');
const skillSrcDir = path.join(repoRoot, 'skills/ha-3d-floorplan');

test('Standalone skill directory runs compile.mjs and privacy-check.mjs in an isolated temp folder with ZERO node_modules', () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ha3d-skill-isolated-'));
  const isolatedSkillDir = path.join(tempRoot, 'ha-3d-floorplan');

  try {
    fs.cpSync(skillSrcDir, isolatedSkillDir, { recursive: true });

    // Confirm zero package.json and zero node_modules in tempRoot and isolatedSkillDir
    assert.equal(fs.existsSync(path.join(tempRoot, 'node_modules')), false);
    assert.equal(fs.existsSync(path.join(isolatedSkillDir, 'node_modules')), false);

    // Confirm self-contained references/ manuals exist, are non-empty, match docs/, and are linked in SKILL.md
    const skillMd = fs.readFileSync(path.join(isolatedSkillDir, 'SKILL.md'), 'utf8');
    for (const refDoc of [
      'templates-gallery.md',
      'ha-zero-to-one-install.md',
      'device-binding-guide.md',
      'external-glb-contract.md'
    ]) {
      const isolatedRefPath = path.join(isolatedSkillDir, 'references', refDoc);
      assert.equal(fs.existsSync(isolatedRefPath), true, `Missing skill reference manual: ${refDoc}`);
      const refContent = fs.readFileSync(isolatedRefPath, 'utf8');
      assert.ok(refContent.length > 1000, `Reference manual ${refDoc} must be non-empty`);
      assert.ok(
        skillMd.includes(`./references/${refDoc}`),
        `SKILL.md must link to ./references/${refDoc}`
      );
      const rootDocContent = fs.readFileSync(path.join(repoRoot, 'docs', refDoc), 'utf8');
      assert.equal(refContent, rootDocContent, `references/${refDoc} must stay in sync with docs/${refDoc}`);
    }

    // Also verify floorplan.schema.json sync between schemas/ and skills/.../assets/
    assert.equal(
      fs.readFileSync(path.join(isolatedSkillDir, 'assets/floorplan.schema.json'), 'utf8'),
      fs.readFileSync(path.join(repoRoot, 'schemas/floorplan.schema.json'), 'utf8')
    );

    // Verify bindings.schema.json includes all 6 themes + 'auto' and optional energy schema
    const bindingsSchema = JSON.parse(
      fs.readFileSync(path.join(isolatedSkillDir, 'assets/bindings.schema.json'), 'utf8')
    );
    assert.deepEqual(bindingsSchema.properties.theme.enum, [
      'auto',
      'warm-ivory',
      'midnight-gold',
      'dusk-aurora',
      'mint-fresh',
      'obsidian-pro',
      'glass-minimal'
    ]);
    assert.ok(bindingsSchema.properties.energy && bindingsSchema.properties.room_sensors);

    const outDir = path.join(tempRoot, 'compiled-out');
    execFileSync(
      process.execPath,
      [
        path.join(isolatedSkillDir, 'scripts/compile.mjs'),
        path.join(isolatedSkillDir, 'assets/templates/3br-sunny-through.json'),
        '--out-dir',
        outDir,
        '--stem',
        'isolated-home'
      ],
      { cwd: isolatedSkillDir, encoding: 'utf8' }
    );

    const reportPath = path.join(outDir, 'report.json');
    const svgPath = path.join(outDir, 'isolated-home.preview.svg');
    assert.equal(fs.existsSync(reportPath), true);
    assert.equal(fs.existsSync(svgPath), true);
    assert.equal(fs.existsSync(path.join(outDir, 'preview.svg')), false, 'Should only emit single <stem>.preview.svg');

    const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
    assert.equal(report.ok, true);
    assert.ok(report.artifacts.glb.startsWith('isolated-home.'));
    assert.equal(fs.existsSync(path.join(outDir, report.artifacts.glb)), true);

    // Run privacy-check.mjs directly inside isolated folder
    const privOut = execFileSync(
      process.execPath,
      [path.join(isolatedSkillDir, 'scripts/privacy-check.mjs'), isolatedSkillDir, outDir],
      { cwd: isolatedSkillDir, encoding: 'utf8' }
    );
    assert.match(privOut, /通过/);
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});

test('Privacy scanner catches JWTs, Bearer tokens, exact GPS coordinates, private entities & sensitive filenames', () => {
  // Construct test tokens dynamically at runtime so static repo scan stays 100% clean
  const fakeJwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJpc3MiOiJoYS10ZXN0In0', 'SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c'].join('.');
  const fakeBearer = 'Bearer ' + 'ha_live_9876543210abcdef123456';
  const fakeGps = '"latitude": ' + '31.' + '431892, "longitude": ' + '119.' + '482716';
  const fakeVendorEntity = 'switch.' + 'linp_cn_' + '2184089391_s5db';
  const fakeTracker = 'person.' + 'family_owner';

  const jwtIssues = scanTextForPrivacyIssues(`token: ${fakeJwt}`, 'config.yaml');
  assert.ok(jwtIssues.some((i) => i.code === 'P_JWT_TOKEN'));

  const bearerIssues = scanTextForPrivacyIssues(`Authorization: ${fakeBearer}`, 'req.txt');
  assert.ok(bearerIssues.some((i) => i.code === 'P_BEARER_TOKEN'));

  const gpsIssues = scanTextForPrivacyIssues(`{ ${fakeGps} }`, 'zone.json');
  assert.ok(gpsIssues.some((i) => i.code === 'P_EXACT_GPS'));

  const entityIssues = scanTextForPrivacyIssues(`entity: ${fakeVendorEntity}\nwho: ${fakeTracker}`, 'cards.yaml');
  assert.ok(entityIssues.some((i) => i.code === 'P_REAL_ENTITY_ID'));
  assert.ok(entityIssues.some((i) => i.code === 'P_TRACKER_ENTITY'));

  const fileIssues = scanTextForPrivacyIssues('binary', 'private/home.' + 'aes');
  assert.ok(fileIssues.some((i) => i.code === 'P_SENSITIVE_FILE'));

  // Private corporate npm registry / lockfile & .npmrc token leak interception
  const fakeTenantRegistry = ['https://packages', ['ali', 'yun'].join(''), 'com/61a2b3c4d5e6/npm/npm-registry/three/-/three-0.180.0.tgz'].join('.');
  const lockIssues = scanTextForPrivacyIssues(`{"resolved": "${fakeTenantRegistry}"}`, 'package-lock.json');
  assert.ok(lockIssues.some((i) => i.code === 'P_PRIVATE_REGISTRY' && i.level === 'error'));

  const customMirrorLock = scanTextForPrivacyIssues('{"resolved": "https://npm.my-company-mirror.com/pkg.tgz"}', 'package-lock.json');
  assert.ok(customMirrorLock.some((i) => i.code === 'P_PRIVATE_REGISTRY'));

  const fakeRcLine = ['//registry.npmjs.org/:_auth', 'Tok', 'en=', 'dummy_test_value_123'].join('');
  const npmrcTokenIssues = scanTextForPrivacyIssues(fakeRcLine, '.npmrc');
  assert.ok(npmrcTokenIssues.some((i) => i.code === 'P_PRIVATE_REGISTRY'));

  // Corporate git email warning vs GitHub noreply email clean pass
  const corpWarn = checkGitCommitIdentity('dev', 'engineer@' + 'internal-corp.cn', 'abc1234');
  assert.ok(corpWarn.some((w) => w.code === 'W_GIT_CORP_EMAIL' && w.level === 'warn'));
  const noreplyClean = checkGitCommitIdentity('leidao', '39399843+leidao@users.noreply.github.com', 'def5678');
  assert.deepEqual(noreplyClean, []);

  // Entire repository text scan must pass with zero privacy errors
  const repoIssues = scanPathForPrivacyIssues(repoRoot);
  assert.deepEqual(repoIssues, []);
});

test('Blindtest #1 regression: privacy-check.mjs passes 0 errors & 0 warnings on packed ha-deploy/ containing real dist/ha-3d-home-card.js', () => {
  const realCardDist = path.join(repoRoot, 'dist/ha-3d-home-card.js');
  if (!fs.existsSync(realCardDist)) {
    execFileSync('npm', ['run', 'build:card'], { cwd: repoRoot, stdio: 'inherit' });
  }
  assert.equal(fs.existsSync(realCardDist), true, 'dist/ha-3d-home-card.js must exist from build:card');

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ha3d-deploy-priv-'));
  try {
    const buildDir = path.join(tempDir, 'build');
    const compiled = compileFloorplan({
      inputPath: path.join(repoRoot, 'demo/samples/blindtest-a-82sqm.json'),
      outDir: buildDir,
      stem: 'blindtest-a',
      writeFiles: true
    });
    assert.equal(compiled.report.ok, true);

    const deployDir = path.join(tempDir, 'ha-deploy');
    const manifest = packHaDeployBundle({
      glbPath: compiled.report.paths.glb,
      cardJsPath: realCardDist,
      bindings: {
        lights: {
          living_main: 'light.demo_living_main',
          living_strip: {
            entity: 'light.demo_living_strip',
            fallback: 'switch.demo_living_strip_wall',
            name: '客厅氛围灯带'
          }
        }
      },
      outDir: deployDir
    });
    assert.equal(manifest.cardBundled, true);
    assert.equal(manifest.warnings.length, 0);

    const issues = scanPathForPrivacyIssues(deployDir, { checkGitHistory: false });
    assert.deepEqual(issues, [], `Expected 0 privacy false positives on Three.js card bundle, got: ${JSON.stringify(issues)}`);

    const cliOut = execFileSync(
      process.execPath,
      [path.join(repoRoot, 'skills/ha-3d-floorplan/scripts/privacy-check.mjs'), '--no-git-check', deployDir],
      { encoding: 'utf8' }
    );
    assert.match(cliOut, /零隐私\/凭据错误/);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
});
