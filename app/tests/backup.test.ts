import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

test('backup stops on failed dump and verifies a separate copy before success',async()=>{
  const root=await mkdtemp(path.join(tmpdir(),'pos-backup-test-'));
  const run=promisify(execFile);
  const bash=process.platform==='win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash';
  try {
    const bin=path.join(root,'bin'),backup=path.join(root,'backups'),mirror=path.join(root,'mirror');
    await mkdir(bin);await mkdir(mirror);
    await writeFile(path.join(bin,'docker'),`#!/usr/bin/env bash
set -euo pipefail
case "$*" in
  *pg_dump*) [[ "\${FAIL_DUMP:-0}" != 1 ]] || exit 7; printf 'verified-test-archive';;
  *pg_restore*) [[ "$(cat)" == verified-test-archive ]];;
  *) exit 0;;
esac
`,{mode:0o755});
    // Pass paths as positional arguments, never interpolate shell code.
    const command='export PATH="$(cd "$1" && pwd):$PATH"; export BACKUP_DIR="$2" BACKUP_MIRROR_DIR="$3" POS_DOCKER_CONTEXT=mock; bash "$4"';
    const args=['-c',command,'backup-test',bin.replaceAll('\\','/'),backup.replaceAll('\\','/'),mirror.replaceAll('\\','/'),path.resolve('../scripts/backup-db-verified.sh').replaceAll('\\','/')];
    await assert.rejects(run(bash,args,{env:{...process.env,FAIL_DUMP:'1'}}));
    assert.deepEqual(await readdir(backup),[]);
    const result=await run(bash,args,{env:{...process.env,FAIL_DUMP:'0'}});
    assert.ok(result.stdout.trim().endsWith('.dump'));
    const files=(await readdir(backup)).filter(f=>f.endsWith('.dump'));
    assert.equal(files.length,1);
    assert.equal(await readFile(path.join(backup,files[0]),'utf8'),await readFile(path.join(mirror,files[0]),'utf8'));
  } finally {
    assert.ok(path.resolve(root).startsWith(path.resolve(tmpdir())+path.sep));
    await rm(root,{recursive:true,force:true});
  }
});

test('scheduled backup enforces retention min-keep and restore drill verifies dump safely', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'pos-backup-sched-'));
  const run = promisify(execFile);
  const bash = process.platform === 'win32' ? 'C:/Program Files/Git/bin/bash.exe' : '/bin/bash';
  try {
    const bin = path.join(root, 'bin');
    const backup = path.join(root, 'backups');
    const mirror = path.join(root, 'mirror');
    await mkdir(bin);
    await mkdir(backup);
    await mkdir(mirror);
    await writeFile(
      path.join(bin, 'docker'),
      `#!/usr/bin/env bash
set -euo pipefail
case "$*" in
  *pg_dump*) printf 'scheduled-test-archive';;
  *pg_restore*--list*) [[ "$(cat)" == scheduled-test-archive ]];;
  *pg_restore*--exit-on-error*) [[ "$(cat)" == scheduled-test-archive ]];;
  *psql*) echo 'tenants=1,products=10,sales=5';;
  *) exit 0;;
esac
`,
      { mode: 0o755 }
    );

    const oldDump = path.join(backup, 'pos_backup_20200101_000000_1.dump');
    const oldSha = `${oldDump}.sha256`;
    await writeFile(oldDump, 'old-dump');
    await writeFile(oldSha, 'old-sha');
    const pastDate = new Date('2020-01-01T00:00:00Z');
    const { utimes } = await import('node:fs/promises');
    await utimes(oldDump, pastDate, pastDate);

    const schedCmd =
      'export PATH="$(cd "$1" && pwd):$PATH"; export BACKUP_DIR="$2" BACKUP_MIRROR_DIR="$3" BACKUP_MIN_KEEP=1 BACKUP_RETENTION_DAYS=7 POS_DOCKER_CONTEXT=mock; bash "$4"';
    const schedArgs = [
      '-c',
      schedCmd,
      'sched-test',
      bin.replaceAll('\\', '/'),
      backup.replaceAll('\\', '/'),
      mirror.replaceAll('\\', '/'),
      path.resolve('../scripts/backup-db-scheduled.sh').replaceAll('\\', '/'),
    ];
    const schedRes = await run(bash, schedArgs);
    const createdDump = schedRes.stdout.trim();
    assert.ok(createdDump.endsWith('.dump'));

    const remaining = (await readdir(backup)).filter(f => f.endsWith('.dump'));
    assert.equal(remaining.length, 1, 'old dump beyond retention should be pruned while keeping BACKUP_MIN_KEEP=1');

    const restoreCmd =
      'export PATH="$(cd "$1" && pwd):$PATH"; export BACKUP_DIR="$2" POS_DOCKER_CONTEXT=mock; bash "$3" "$4"';
    const restoreArgs = [
      '-c',
      restoreCmd,
      'restore-test',
      bin.replaceAll('\\', '/'),
      backup.replaceAll('\\', '/'),
      path.resolve('../scripts/restore-db-verify.sh').replaceAll('\\', '/'),
      createdDump.replaceAll('\\', '/'),
    ];
    const restoreRes = await run(bash, restoreArgs);
    assert.match(restoreRes.stdout, /Restore drill OK/);
    assert.match(restoreRes.stdout, /tenants=1,products=10,sales=5/);
  } finally {
    assert.ok(path.resolve(root).startsWith(path.resolve(tmpdir()) + path.sep));
    await rm(root, { recursive: true, force: true });
  }
});
