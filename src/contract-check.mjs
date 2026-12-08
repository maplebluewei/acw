import { spawnSync } from 'node:child_process';
import { excerpt } from './observation.mjs';
import { buildSpawnCommand } from './targets.mjs';

/**
 * Zero-token offline CLI flag contracts verified against `--help` output.
 * Detects upstream CLI breaking flag changes immediately without accounts or API calls.
 */
export const CLI_CONTRACT_SPECS = {
  agy: [
    {
      args: ['--help'],
      requiredFlags: [
        '--print',
        '--model',
        '--output-format',
        '--print-timeout',
        '--add-dir',
        '--conversation',
        '--mode',
        '--dangerously-skip-permissions',
        '--sandbox',
      ],
    },
  ],
  codex: [
    {
      args: ['exec', '--help'],
      requiredFlags: [
        '--json',
        '--ephemeral',
        '--skip-git-repo-check',
        '--dangerously-bypass-approvals-and-sandbox',
        '--sandbox',
        '--config',
        '--model',
      ],
    },
    {
      args: ['exec', 'resume', '--help'],
      requiredFlags: [
        '--json',
        '--skip-git-repo-check',
        '--dangerously-bypass-approvals-and-sandbox',
        '--config',
        '--model',
      ],
    },
  ],
  claude: [
    {
      args: ['--help'],
      requiredFlags: [
        '--print',
        '--output-format',
        '--verbose',
        '--add-dir',
        '--resume',
        '--model',
        '--permission-mode',
        '--dangerously-skip-permissions',
        '--disallowed-tools',
      ],
      // 2.1.x-only. The driver probes `--help` and drops whatever is missing, so an
      // older binary is a degraded capability, not drift.
      optionalFlags: [
        '--effort',
        '--permission-prompts',
        '--restricted',
        '--no-session-persistence',
      ],
    },
  ],
  dsh: [
    {
      args: ['--help'],
      requiredFlags: ['--profile', '--patch'],
    },
    {
      args: ['--profile', 'headless', '--help'],
      requiredFlags: [
        '--json',
        '--session-id',
        '--permission-mode',
        '--approval-policy',
        '--add-dir',
      ],
    },
  ],
  grok: [
    {
      args: ['--help'],
      requiredFlags: [
        '--single',
        '--output-format',
        '--cwd',
        '--resume',
        '--model',
        '--reasoning-effort',
        '--permission-mode',
        '--always-approve',
        '--disallowed-tools',
        '--deny',
        '--sandbox',
      ],
    },
  ],
  cursor: [
    {
      args: ['--help'],
      requiredFlags: [
        '-p',
        '--print',
        '--output-format',
        '--resume',
        '--continue',
        '--model',
        '--mode',
        '--plan',
        '--force',
        '--sandbox',
        '--workspace',
        '--trust',
      ],
    },
  ],
  kiro: [
    {
      args: ['chat', '--help'],
      requiredFlags: [
        '--no-interactive',
        '--output-format',
        '--v3',
        '--v2',
        '--model',
        '--effort',
        '--trust-all-tools',
        '--trust-tools',
        '--trust-workspace',
        '--resume-id',
        '--resume',
        '--wrap',
        '--agent-engine',
        '--mode',
        '--list-models',
      ],
    },
  ],
};

function formatProbeFailure(r) {
  const exitLabel = r.signal ? `signal ${r.signal}` : `exit ${r.status}`;
  const raw = (r.stderr || '').trim() || (r.stdout || '').trim();
  if (!raw) return exitLabel;
  return `${exitLabel}: ${excerpt(raw.replace(/\s+/g, ' '), 240).text}`;
}

function runHelpProbe(binary, probeArgs) {
  const spawnCmd = buildSpawnCommand(binary, probeArgs);
  const r = spawnSync(spawnCmd.cmd, spawnCmd.args, {
    encoding: 'utf8',
    timeout: 5000,
    windowsHide: true,
    windowsVerbatimArguments: Boolean(spawnCmd.windowsVerbatimArguments),
  });
  if (r.error) {
    return { ok: false, output: '', error: r.error.message };
  }
  if (r.status !== 0) {
    return { ok: false, output: '', error: formatProbeFailure(r) };
  }
  const output = `${r.stdout || ''}\n${r.stderr || ''}`;
  return { ok: true, output, error: null };
}

export function checkTargetCliContract(targetId, binary) {
  const probes = CLI_CONTRACT_SPECS[targetId];
  if (!probes) {
    return {
      ok: false,
      probes_checked: 0,
      verified_flags: 0,
      missing_flags: [],
      missing_optional_flags: [],
      error: `unknown target ${targetId}`,
    };
  }
  if (!binary) {
    return {
      ok: false,
      probes_checked: 0,
      verified_flags: 0,
      missing_flags: [],
      missing_optional_flags: [],
      error: 'binary not installed',
    };
  }

  const missingFlags = [];
  const missingOptionalFlags = [];
  let verifiedFlags = 0;

  for (const probe of probes) {
    const res = runHelpProbe(binary, probe.args);
    if (!res.ok) {
      return {
        ok: false,
        probes_checked: probes.length,
        verified_flags: verifiedFlags,
        missing_flags: missingFlags,
        missing_optional_flags: missingOptionalFlags,
        error: `probe \`${targetId} ${probe.args.join(' ')}\` failed: ${res.error}`,
      };
    }
    for (const flag of probe.requiredFlags) {
      if (res.output.includes(flag)) {
        verifiedFlags += 1;
      } else {
        missingFlags.push(`${probe.args.join(' ')}: ${flag}`);
      }
    }
    for (const flag of probe.optionalFlags || []) {
      if (res.output.includes(flag)) {
        verifiedFlags += 1;
      } else {
        missingOptionalFlags.push(`${probe.args.join(' ')}: ${flag}`);
      }
    }
  }

  return {
    ok: missingFlags.length === 0,
    probes_checked: probes.length,
    verified_flags: verifiedFlags,
    missing_flags: missingFlags,
    missing_optional_flags: missingOptionalFlags,
    error: null,
  };
}

export function checkAllInstalledContracts(discovered) {
  const contracts = {};
  let allOk = true;
  for (const [id, info] of Object.entries(discovered)) {
    if (!info?.installed || !info.driverReady) continue;
    const report = checkTargetCliContract(id, info.binary);
    contracts[id] = report;
    if (!report.ok) allOk = false;
  }
  return { allOk, contracts };
}
