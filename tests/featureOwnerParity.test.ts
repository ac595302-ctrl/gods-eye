import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';
import {requireGitHistory} from './gitHistory.ts';
// The verifier reads retired and reviewed sources from Git (git show <commit>:<file>).
requireGitHistory('featureOwnerParity',['f6dee429','2534ad09']);
const result=spawnSync(process.execPath,['--import','tsx','scripts/verifyFeatureOwnerMigration.mjs'],{encoding:'utf8',maxBuffer:1024*1024});assert.equal(result.status,0,result.stderr);console.log(result.stdout.trim());
