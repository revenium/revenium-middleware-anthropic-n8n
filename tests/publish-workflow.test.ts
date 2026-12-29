import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { load } from 'js-yaml';

interface WorkflowStep {
  name: string;
  run?: string;
  uses?: string;
  'continue-on-error'?: string | boolean;
}

interface WorkflowJob {
  needs?: string | string[];
  if?: string;
  permissions?: Record<string, string>;
  steps: WorkflowStep[];
}

interface Workflow {
  jobs: Record<string, WorkflowJob>;
}

type ScanVerdict = 'clean' | 'threat';

const repositoryRoot = path.resolve(__dirname, '..');
const workflowPath = path.join(repositoryRoot, '.github/workflows/publish.yml');
const eicarSha256 = '275a021bbfb6489e54d471899f7db9d1663fc695ec2fe2a2c4538aabf651fd0f';

const readWorkflow = (): Workflow => load(readFileSync(workflowPath, 'utf8')) as Workflow;

const job = (name: string): WorkflowJob => {
  const found = readWorkflow().jobs[name];
  if (!found) throw new Error(`The publish workflow has no job ${name}`);
  return found;
};

const step = (jobName: string, stepName: string): WorkflowStep => {
  const found = job(jobName).steps.find(candidate => candidate.name === stepName);
  if (!found) throw new Error(`The job ${jobName} has no step ${stepName}`);
  return found;
};

const runScript = (jobName: string, stepName: string, cwd: string, env: Record<string, string> = {}) => {
  const script = step(jobName, stepName).run ?? '';
  return spawnSync('bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', script], {
    cwd,
    env: { ...process.env, ...env },
    encoding: 'utf8',
  });
};

const sha256 = (content: Buffer | string) => createHash('sha256').update(content).digest('hex');

interface ClamavFinding {
  path: string;
  signature: string;
}

const scanReport = (
  verdict: ScanVerdict,
  files: { path: string; content: string }[],
  findings: ClamavFinding[] = verdict === 'threat' ? [{ path: files[0]?.path ?? '', signature: 'Eicar-Test-Signature' }] : [],
) => ({
  verdict,
  scannedAt: '2026-12-28T11:47:52Z',
  files: files.map(file => ({ path: file.path, size: file.content.length, sha256: sha256(file.content) })),
  clamav: {
    result: verdict,
    version: '1.5.5',
    definitions: { version: '28224', date: '2026-12-28T06:25:39Z' },
    findings,
  },
  osvScanner: {
    result: 'clean',
    version: '2.8.1',
    lockfiles: [{ path: 'package-lock.json', packages: 42, malicious: [] }],
  },
});

const failedScanReport = { verdict: 'error', error: 'the ClamAV definitions could not be updated.' };

describe('publish workflow', () => {
  let workDir: string;

  beforeEach(() => {
    workDir = mkdtempSync(path.join(tmpdir(), 'publish-workflow-'));
  });

  afterEach(() => {
    rmSync(workDir, { recursive: true, force: true });
  });

  describe('publishing outside the workflow', () => {
    it('refuses a publish run from a laptop', () => {
      const packageJson = JSON.parse(readFileSync(path.join(repositoryRoot, 'package.json'), 'utf8'));

      const result = spawnSync('sh', ['-c', packageJson.scripts.prepublishOnly], { encoding: 'utf8' });

      expect(result.status).toBe(1);
      expect(result.stderr).toContain('Publish workflow');
    });
  });

  describe('order of the release jobs', () => {
    it('scans the built package before the publish job can start', () => {
      expect(job('scan').needs).toBe('build');
      expect(job('publish').needs).toBe('scan');
      expect(job('release').needs).toBe('publish');
    });

    it('stops the scan job on a threat or a scanner failure except in the EICAR rehearsal', () => {
      const scanStep = job('scan').steps.find(candidate => candidate.uses?.startsWith('revenium/.github/malware-scan@'));

      expect(scanStep?.['continue-on-error']).toBe('${{ inputs.inject_eicar == true }}');
    });

    it('publishes only from a tag pushed to the public repository, never from a rehearsal', () => {
      const condition = job('publish').if ?? '';

      expect(condition).toContain("github.event_name == 'push'");
      expect(condition).toContain("github.ref_type == 'tag'");
      expect(condition).toContain("github.repository == 'revenium/revenium-middleware-anthropic-n8n'");
    });

    it('publishes with a short-lived GitHub identity token instead of a stored npm token', () => {
      const workflowText = readFileSync(workflowPath, 'utf8');

      expect(job('publish').permissions).toEqual({ 'id-token': 'write' });
      expect(workflowText).not.toMatch(/secrets\.|NODE_AUTH_TOKEN|NPM_TOKEN/);
    });
  });

  describe('tag check', () => {
    const tagCheck = 'Require the tag to match the package version and to be on main';

    const git = (...args: string[]) => {
      const result = spawnSync('git', args, { cwd: workDir, encoding: 'utf8' });
      if (result.status !== 0) throw new Error(result.stderr);
      return result.stdout.trim();
    };

    const commit = (version: string) => {
      writeFileSync(path.join(workDir, 'package.json'), JSON.stringify({ version }));
      git('add', 'package.json');
      git('-c', 'user.name=test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', version);
      return git('rev-parse', 'HEAD');
    };

    beforeEach(() => {
      git('init', '-q');
    });

    it('accepts a tag that matches the package version on a commit of main', () => {
      git('update-ref', 'refs/remotes/origin/main', commit('0.2.0'));

      const result = runScript('build', tagCheck, workDir, { GITHUB_REF_NAME: 'v0.2.0' });

      expect(result.status).toBe(0);
    });

    it('refuses a tag that does not match the package version', () => {
      git('update-ref', 'refs/remotes/origin/main', commit('0.2.0'));

      const result = runScript('build', tagCheck, workDir, { GITHUB_REF_NAME: 'v0.2.1' });

      expect(result.status).toBe(1);
      expect(result.stdout).toContain('does not match version 0.2.0');
    });

    it('refuses a tag on a commit that is not on main', () => {
      git('update-ref', 'refs/remotes/origin/main', commit('0.1.9'));
      commit('0.2.0');

      const result = runScript('build', tagCheck, workDir, { GITHUB_REF_NAME: 'v0.2.0' });

      expect(result.status).toBe(1);
      expect(result.stdout).toContain('is not on main');
    });
  });

  describe('checksum gate before publishing', () => {
    const checksumGate = 'Require the package to have the checksum that was scanned';
    const packageFile = { path: 'n8n-nodes-revenium-anthropic-0.2.0.tgz', content: 'packed package' };

    const prepare = (report: object) => {
      mkdirSync(path.join(workDir, 'release'));
      mkdirSync(path.join(workDir, 'scan-report'));
      writeFileSync(path.join(workDir, 'release', packageFile.path), packageFile.content);
      writeFileSync(path.join(workDir, 'scan-report', 'report.json'), JSON.stringify(report));
    };

    it('lets through the package the scan found clean', () => {
      prepare(scanReport('clean', [packageFile]));

      const result = runScript('publish', checksumGate, workDir);

      expect(result.status).toBe(0);
      expect(result.stdout).toContain(`${sha256(packageFile.content)} matches the scan report`);
    });

    it('stops a package the scan reported as a threat', () => {
      prepare(scanReport('threat', [packageFile]));

      expect(runScript('publish', checksumGate, workDir).status).toBe(1);
    });

    it('stops the release when the scanner crashed or its definitions were out of date', () => {
      prepare(failedScanReport);

      expect(runScript('publish', checksumGate, workDir).status).toBe(1);
    });

    it('stops a package whose checksum differs from the one that was scanned', () => {
      prepare(scanReport('clean', [{ ...packageFile, content: 'another build' }]));

      expect(runScript('publish', checksumGate, workDir).status).toBe(1);
    });

    it('stops the release when the scan covered more files than the one package', () => {
      prepare(scanReport('clean', [packageFile, { path: 'extra.tgz', content: 'extra' }]));

      expect(runScript('publish', checksumGate, workDir).status).toBe(1);
    });
  });

  describe('EICAR rehearsal', () => {
    const eicarCheck = 'Require the scan to report the EICAR test file as a threat';

    const prepareReport = (report: object) => {
      mkdirSync(path.join(workDir, 'scan-report'));
      writeFileSync(path.join(workDir, 'scan-report', 'report.json'), JSON.stringify(report));
    };

    it('packs the standard EICAR test file into the built output', () => {
      mkdirSync(path.join(workDir, 'dist'));

      const result = runScript('build', 'Add the EICAR test file', workDir);

      expect(result.status).toBe(0);
      expect(sha256(readFileSync(path.join(workDir, 'dist', 'eicar.com')))).toBe(eicarSha256);
    });

    it('passes the rehearsal only when the scan reports the EICAR test file in the packed package', () => {
      prepareReport(scanReport('threat', [{ path: 'n8n-nodes-revenium-anthropic-0.2.0.tgz', content: 'eicar' }]));

      expect(runScript('scan', eicarCheck, workDir).status).toBe(0);
    });

    it('fails the rehearsal when the threat comes from another finding than the EICAR test file', () => {
      prepareReport(
        scanReport('threat', [{ path: 'n8n-nodes-revenium-anthropic-0.2.0.tgz', content: 'eicar' }], [
          { path: 'package-lock.json', signature: 'Js.Malware.Agent-1' },
        ]),
      );

      expect(runScript('scan', eicarCheck, workDir).status).toBe(1);
    });

    it('fails the rehearsal when the scan lets the EICAR test file through', () => {
      prepareReport(scanReport('clean', [{ path: 'n8n-nodes-revenium-anthropic-0.2.0.tgz', content: 'eicar' }]));

      expect(runScript('scan', eicarCheck, workDir).status).toBe(1);
    });

    it('fails the rehearsal when the scan did not complete', () => {
      prepareReport(failedScanReport);

      expect(runScript('scan', eicarCheck, workDir).status).toBe(1);
    });
  });

  describe('scan report on the GitHub release', () => {
    const attachStep = 'Attach the scan report to the release, creating the release when the tag has none';

    const runWithGh = (releaseExists: boolean) => {
      const binDir = path.join(workDir, 'bin');
      const ghLog = path.join(workDir, 'gh.log');
      mkdirSync(binDir);
      writeFileSync(
        path.join(binDir, 'gh'),
        `#!/usr/bin/env bash\necho "$@" >> "${ghLog}"\n[ "$1 $2" != "release view" ] || exit ${releaseExists ? 0 : 1}\n`,
      );
      chmodSync(path.join(binDir, 'gh'), 0o755);
      const result = runScript('release', attachStep, workDir, {
        PATH: `${binDir}:${process.env.PATH}`,
        GITHUB_REF_NAME: 'v0.2.0',
      });
      return { status: result.status, calls: readFileSync(ghLog, 'utf8').trim().split('\n') };
    };

    it('adds the report to an existing release', () => {
      const { status, calls } = runWithGh(true);

      expect(status).toBe(0);
      expect(calls[1]).toBe('release upload v0.2.0 scan-report/report.json --clobber');
    });

    it('creates the release with the report when the tag has none', () => {
      const { status, calls } = runWithGh(false);

      expect(status).toBe(0);
      expect(calls[1]).toMatch(/^release create v0\.2\.0 scan-report\/report\.json --verify-tag --title v0\.2\.0 --notes /);
      expect(calls[1]).toContain('https://www.npmjs.com/package/n8n-nodes-revenium-anthropic/v/0.2.0');
    });
  });

  describe('export to the public repository', () => {
    const allowlist = () =>
      readFileSync(path.join(repositoryRoot, 'public-allowlist-n8n.txt'), 'utf8')
        .split('\n')
        .map(line => line.trim())
        .filter(Boolean);

    it('exports the workflow and every file its build reads', () => {
      expect(allowlist()).toEqual(
        expect.arrayContaining([
          '.github/workflows/publish.yml',
          'package-lock.json',
          'gulpfile.cjs',
          'eslint.config.js',
        ]),
      );
    });

    it('lets the exported repository commit the lockfile npm ci needs', () => {
      const result = spawnSync('git', ['check-ignore', '--no-index', 'package-lock.json'], {
        cwd: repositoryRoot,
        encoding: 'utf8',
      });

      expect(result.status).toBe(1);
    });
  });
});
