'use strict';

const { spawnSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const OFFLINE_CONFIG_PATH = 'src-tauri/tauri.offline-win.conf.json';

function parseBuildArgs(args) {
  let target = null;
  let debug = false;

  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if ((arg === '--target' || arg === '-t') && i + 1 < args.length) {
      target = args[i + 1];
      i += 1;
    } else if (arg.startsWith('--target=')) {
      target = arg.slice('--target='.length);
    } else if (arg.startsWith('-t=')) {
      target = arg.slice('-t='.length);
    } else if (arg === '--debug' || arg === '-d') {
      debug = true;
    }
  }

  return { target, profile: debug ? 'debug' : 'release' };
}

function isStandardNsisArtifact(fileName) {
  if (/-offline-setup\.exe$/i.test(fileName)) {
    return false;
  }
  return (
    /-setup\.exe$/i.test(fileName) ||
    /-setup\.exe\.sig$/i.test(fileName) ||
    /-setup\.nsis\.zip$/i.test(fileName) ||
    /-setup\.nsis\.zip\.sig$/i.test(fileName)
  );
}

function moveFileCrossDevice(src, dest) {
  try {
    fs.renameSync(src, dest);
  } catch (err) {
    if (err && err.code === 'EXDEV') {
      fs.copyFileSync(src, dest);
      fs.unlinkSync(src);
    } else {
      throw err;
    }
  }
}

function main() {
  const args = process.argv.slice(2);
  const { target, profile } = parseBuildArgs(args);
  const desktopRoot = path.resolve(__dirname, '..');
  const targetParts = target ? [target, profile] : [profile];
  const nsisDir = path.join(desktopRoot, 'src-tauri', 'target', ...targetParts, 'bundle', 'nsis');

  const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'fahinex-nsis-bak-'));
  const backedUpFiles = [];
  let exitCode = 1;

  try {
    if (fs.existsSync(nsisDir)) {
      for (const entry of fs.readdirSync(nsisDir, { withFileTypes: true })) {
        if (!entry.isFile() || !isStandardNsisArtifact(entry.name)) {
          continue;
        }
        const srcPath = path.join(nsisDir, entry.name);
        const bakPath = path.join(backupDir, entry.name);
        moveFileCrossDevice(srcPath, bakPath);
        backedUpFiles.push(entry.name);
      }
    }

    const tauriCli = require.resolve('@tauri-apps/cli/tauri.js', { paths: [desktopRoot] });
    const result = spawnSync(
      process.execPath,
      [tauriCli, 'build', '--config', OFFLINE_CONFIG_PATH, ...args],
      { cwd: desktopRoot, stdio: 'inherit' }
    );

    if (result.error) {
      throw result.error;
    }

    exitCode = typeof result.status === 'number' ? result.status : 1;

    if (exitCode === 0 && fs.existsSync(nsisDir)) {
      for (const entry of fs.readdirSync(nsisDir, { withFileTypes: true })) {
        if (!entry.isFile()) {
          continue;
        }
        if (/-setup\.exe$/i.test(entry.name) && !/-offline-setup\.exe$/i.test(entry.name)) {
          const srcExe = path.join(nsisDir, entry.name);
          const offlineExe = path.join(
            nsisDir,
            entry.name.replace(/-setup\.exe$/i, '-offline-setup.exe')
          );
          if (fs.existsSync(offlineExe)) {
            fs.unlinkSync(offlineExe);
          }
          fs.renameSync(srcExe, offlineExe);
        }
      }
    }
  } finally {
    if (backedUpFiles.length > 0) {
      fs.mkdirSync(nsisDir, { recursive: true });
      for (const fileName of backedUpFiles) {
        const bakPath = path.join(backupDir, fileName);
        if (fs.existsSync(bakPath)) {
          const destPath = path.join(nsisDir, fileName);
          if (fs.existsSync(destPath)) {
            fs.unlinkSync(destPath);
          }
          moveFileCrossDevice(bakPath, destPath);
        }
      }
    }
    fs.rmSync(backupDir, { recursive: true, force: true });
  }

  process.exit(exitCode);
}

main();
