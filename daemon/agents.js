// Aioc agent launch configs: how claude / codex / agy / pi / pwsh are spawned, with per-invocation
// status hooks injected. Nothing here touches global agent configs (~/.claude, ~/.codex, ~/.pi, ~/.gemini).
const fs = require('fs');
const path = require('path');
const state = require('./state');

const HOOK = path.join(__dirname, 'hooks', 'agent-hook.js');
const PI_EXT = path.join(__dirname, 'hooks', 'aioc-pi-ext.ts');
const BIN = path.join(__dirname, '..', 'bin');
const fwd = p => p.replace(/\\/g, '/');

const AGENTS = ['claude', 'codex', 'agy', 'pi', 'pwsh'];

// Environment for spawned sessions: inherit, but strip CLAUDE* and ANTIGRAVITY_* session markers
// (a parent session that spawned the daemon must not leak its conversation/CLI state into child sessions)
// and add Aioc markers.
function buildEnv(port, sessionId, agent) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLAUDE|ANTIGRAVITY_|AGY_)/i.test(k)) continue;
    env[k] = v;
  }
  env.AIOC_PORT = String(port);
  env.AIOC_SESSION = sessionId;
  // bin/ (aioc-ctl) nur fuer Aioc-Sessions vorne in den PATH - global wird nichts installiert
  const pathKey = Object.keys(env).find(k => k.toLowerCase() === 'path') || 'PATH';
  env[pathKey] = BIN + path.delimiter + (env[pathKey] || '');
  return env;
}

// ~/.aioc/claude-settings.json — passed via `claude --settings`. Verified 2026-08-30: hooks from
// --settings run IN ADDITION to global/project hooks, so nothing of the user's setup is replaced.
function writeClaudeSettings() {
  const H = { type: 'command', command: `node "${HOOK}" claude` };
  const plain = () => [{ hooks: [H] }];
  // Nach jedem Tool-Aufruf, aber im Hintergrund: Claude wartet nicht auf den Hook
  const background = () => [{ hooks: [{ ...H, async: true }] }];
  const settings = {
    hooks: {
      SessionStart: plain(),
      UserPromptSubmit: plain(),
      PreToolUse: plain(),
      PostToolUse: background(),
      PostToolUseFailure: background(),
      PermissionRequest: plain(),
      Notification: plain(),
      Stop: plain(),
      SessionEnd: plain(),
    },
  };
  fs.writeFileSync(state.claudeSettingsFile, JSON.stringify(settings, null, 2));
  return state.claudeSettingsFile;
}

// Codex hooks per invocation via -c overrides. Verified 2026-08-30 (exec): UserPromptSubmit and
// Stop fire, env + session_id arrive. TOML literal strings + forward slashes are mandatory.
function codexHookArgs() {
  const cmd = `node ${fwd(HOOK)} codex`;
  const mk = ev => `hooks.${ev}=[{hooks=[{type='command',command='${cmd}'}]}]`;
  const out = [];
  for (const ev of ['SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PermissionRequest', 'Stop']) out.push('-c', mk(ev));
  return out;
}

function splitArgs(str) {
  if (!str) return [];
  const out = [];
  const re = /"([^"]*)"|'([^']*)'|(\S+)/g;
  let m;
  while ((m = re.exec(str))) out.push(m[1] ?? m[2] ?? m[3]);
  return out;
}

// Standard fuer alle Sessions (User-Vorgabe 04.10.2026 / 26.10.2026): Claude mit Remote Control,
// Codex im Yolo-Modus, Antigravity (agy) mit Yolo + Remote Control. Bringen die Session-Args selbst
// etwas dazu mit, gewinnen diese - Codex bricht bei doppeltem --yolo oder --yolo + --full-auto mit Exit 2 ab.
const hasArg = (extra, re) => extra.some(a => re.test(a));
const CLAUDE_RC = /^--remote-control(=|$)/;
const CODEX_POLICY = /^(--yolo|--dangerously-bypass-approvals-and-sandbox|--full-auto|--approve-for-me|-a|--ask-for-approval|-s|--sandbox)(=|$)/;
const AGY_POLICY = /^(--dangerously-skip-permissions|--mode|--sandbox)(=|$)/;
const AGY_RESUME = /^(-c|--continue|--conversation)(=|$)/;

// Build the spawn spec for a session. entry: {agent, cwd, args, agentSessionId}; resume: reuse
// the agent's own conversation persistence after daemon/PC restart.
function buildSpawn(entry, port, { resume = false } = {}) {
  const extra = splitArgs(entry.args);
  // Eigene Variablen der Session kommen nach dem Filter - so kann z. B. CLAUDE_CONFIG_DIR eine
  // Session mit einem anderen Claude-Konto starten
  const env = { ...buildEnv(port, entry.id, entry.agent), ...(entry.env || {}) };
  // Antigravity CLI (agy >= 1.4): Status- und Titelmeldungen per OSC 7501 aktivieren
  if (entry.agent === 'agy' && !env.AGY_CLI_OSC7501) env.AGY_CLI_OSC7501 = 'on';
  switch (entry.agent) {
    case 'claude': {
      const settings = writeClaudeSettings();
      const args = ['/c', 'claude'];
      // vor --settings: der optionale Name von --remote-control darf keinen Prompt schlucken
      if (!hasArg(extra, CLAUDE_RC)) args.push('--remote-control');
      args.push('--settings', settings);
      if (resume && entry.agentSessionId) args.push('--resume', entry.agentSessionId);
      return { file: 'cmd.exe', args: [...args, ...extra], env };
    }
    case 'codex': {
      const args = ['/c', 'codex'];
      if (resume && entry.agentSessionId) args.push('resume', entry.agentSessionId);
      if (!hasArg(extra, CODEX_POLICY)) args.push('--dangerously-bypass-approvals-and-sandbox');
      // Codex' Hook-Trust-Dialog ist one-shot: einmal weggeklickt, laufen Hooks still nie.
      // Die Aioc-Hooks sind unsere eigenen -c-Injektionen, daher Trust hier bewusst umgehen.
      args.push('--dangerously-bypass-hook-trust');
      return { file: 'cmd.exe', args: [...args, ...codexHookArgs(), ...extra], env };
    }
    case 'agy': {
      const args = ['/c', 'agy'];
      if (!hasArg(extra, CLAUDE_RC)) args.push('--remote-control');
      if (!hasArg(extra, AGY_POLICY)) args.push('--dangerously-skip-permissions');
      if (resume && !hasArg(extra, AGY_RESUME)) {
        args.push(...(entry.agentSessionId ? ['--conversation', entry.agentSessionId] : ['--continue']));
      }
      // agy (Bubbletea v2 inline) schreibt Go-Logzeilen wie "Read loop (req N): err=context canceled"
      // nach stderr. Im ConPTY verschiebt jede Zeile den echten Cursor ohne Wissen des Renderers und
      // zerstoert anschliessende Neuzeichnungen (z. B. Fragen-Seitenwechsel). Die TUI nutzt stdout/CONOUT$.
      const hasStderrRedirect = extra.some(a => /^2>/.test(a));
      const stderrFile = hasStderrRedirect ? null : state.stderrPath(entry.id);
      const redir = stderrFile ? ['2>', stderrFile] : [];
      return { file: 'cmd.exe', args: [...args, ...extra, ...redir], env, stderrFile };
    }
    case 'pi': {
      const args = ['/c', 'pi', '-e', PI_EXT];
      if (resume) args.push(...(entry.agentSessionId ? ['--session', entry.agentSessionId] : ['--continue']));
      return { file: 'cmd.exe', args: [...args, ...extra], env };
    }
    case 'pwsh':
    default:
      return { file: 'pwsh.exe', args: ['-NoLogo', ...extra], env };
  }
}

module.exports = { AGENTS, buildSpawn, writeClaudeSettings };
