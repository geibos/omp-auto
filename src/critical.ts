// Visible operations only. Never expand variables, consult the filesystem or run input.
export const deletion = 'Безвозвратное удаление файлов';
const discard = 'Потеря изменений или истории Git';
const storage = 'Перезапись диска или файловой системы';
const identity = 'Изменение ключей доступа или системной конфигурации';
const database = 'Удаление данных из базы';
const shutdown = 'Выключение или перезагрузка системы';
const outage = 'Остановка сервиса или удаление инфраструктуры';
const production = /(?:^|[^a-z])(?:prod(?:uction)?|prd|live)(?![a-z])/i;
const maxDepth = 10;

function target(path: string): string | undefined {
  const name = path.replace(/^file:\/\//, '').replace(/\/(?:\.\/|\/)+/g, '/');
  if (/^\/dev\/(?:r?disk\d|[svh]d[a-z]|xvd[a-z]|nvme\d|mmcblk\d|mapper\/|md\d|disk\/)/.test(name)) return storage;
  if (/^\/(?:(?:private\/)?etc|boot|(?:System\/)?Library\/LaunchDaemons)\//.test(name)
    || /(?:^|\/)\.(?:ssh|gnupg)\//.test(name)
    || /(?:^|\/)\.(?:aws\/(?:credentials|config)|kube\/config|docker\/config\.json|netrc|git-credentials|gitconfig)$/.test(name)) return identity;
}

function sql(text: string): string | undefined {
  if (/\b(?:drop\s+(?:database|schema|table|tablespace|collection|keyspace|column|partition|role|user)|truncate|flush(?:db|all))\b/i.test(text)
    || /\bdelete\s+from\s+[\w."`]+\s*(?:;|$)/i.test(text)) return database;
}

function mcp(name: string, input: Record<string, unknown>): string | undefined {
  const action = name.replace(/([a-z])([A-Z])/g, '$1_$2').toLowerCase();
  if (/[_-](?:unlink|(?:remove|delete)[_-](?:file|directory))(?:[_-]|$)/.test(action)) return deletion;
  if (/(?:^|[_-])(?:delete|destroy|purge|wipe|unlink|truncate|drop|terminate|shutdown|reboot)(?:[_-]|$)/.test(action)
    || /[_-](?:remove|clear)[_-](?:file|directory|bucket|volume|repository|database|table|cluster)/.test(action)) {
    return 'Разрушительная операция MCP';
  }
  if (/[_-]scale(?:[_-]|$)/.test(action) && (input.replicas === 0 || input.replicas === '0')) return outage;
  if (/(?:^|[_-])(?:stop|kill|restart|suspend)(?:[_-]|$)/.test(action)
    && (production.test(action) || /(?:service|cluster|instance|server|deployment|database)/.test(action)
      || [input.environment, input.context, input.host, input.namespace, input.name].some(x => typeof x === 'string' && production.test(x)))) return outage;
  if (/(?:sql|postgres|mysql|database|_query$)/.test(action)) {
    const query = input.sql ?? input.query;
    if (typeof query === 'string') return sql(query);
  }
  if (/(?:command|shell|bash|exec)$/.test(action) && typeof input.command === 'string') return shell(input.command);
}

function git(args: string[]): string | undefined {
  const verb = args[0];
  const has = (pattern: RegExp) => args.some(arg => pattern.test(arg));
  const short = (flag: string) => args.some(arg => /^-[a-zA-Z]+$/.test(arg) && arg.includes(flag));
  if (/^(?:push|clean|rm)$/.test(verb) && (args.includes('--dry-run') || short('n'))) return;
  const force = short('f') || has(/^--force(?:-with-lease(?:=.*)?)?$/);
  if (verb === 'rm' && !args.includes('--cached')) return deletion;
  if ((verb === 'reset' && args.includes('--hard')) || (verb === 'clean' && force)
    || (verb === 'push' && (force || has(/^(?:\+|:.|--delete$|-d$|--mirror$)/)))
    || (verb === 'branch' && (short('D') || (force && short('d'))))
    || (verb === 'stash' && /^(?:clear|drop)$/.test(args[1]))
    || (verb === 'restore' && (!has(/^(?:--staged|-S)$/) || has(/^(?:--worktree|-W)$/)))
    || (verb === 'checkout' && has(/^(?:--|\.|:\/)$/))
    || ((verb === 'checkout' || verb === 'switch') && (force || args.includes('--discard-changes')))) return discard;
}

// Skip wrapper options, including common ones that take a separate value.
function operand(words: string[], from: number, takesValue: RegExp): number {
  let i = from;
  while (words[i]?.startsWith('-')) {
    const option = words[i++];
    if (option === '--') break;
    if (takesValue.test(option)) i++;
  }
  return i;
}

function infrastructure(cmd: string, words: string[], from: number, prod: boolean): string | undefined {
  const provision = /^(?:terraform|terragrunt|tofu|pulumi|cdk)$/.test(cmd);
  const cloud = /^(?:aws|gcloud|az|doctl|eksctl)$/.test(cmd);
  const cluster = /^(?:kubectl|oc|helm)$/.test(cmd);
  const container = /^(?:docker|docker-compose|podman|nerdctl)$/.test(cmd);
  const service = /^(?:systemctl|service|supervisorctl|pm2|launchctl|kill|pkill|killall)$/.test(cmd);
  if (!(provision || cloud || cluster || container || service)) return;
  const args = words.slice(from);
  if (args.some(arg => /^--dry-run(?:=(?:client|server))?$/.test(arg))) return;
  const has = (pattern: RegExp) => args.some(arg => pattern.test(arg));
  const action = args[operand(args, 0, /^(?:-[npfH]|--namespace|--context|--kubeconfig|--cluster|--host|--profile|--region|--project)$/)];
  if (/^(?:get|describe|show|list|inspect|status|logs|ps|top|events|diff|plan|explain|help)$/.test(action)) return;
  const zero = args.some((arg, i) => /^--(?:replicas|desired-count|desired-capacity|nodes|num-nodes)(?:=0)?$/.test(arg)
    && (arg.endsWith('=0') || args[i + 1] === '0'));
  if (provision) {
    if (args.includes('destroy') || (args.includes('apply') && args.includes('-destroy'))) return outage;
    return;
  }
  if (cloud) {
    if (zero || has(/^(?:delete|destroy|terminate|stop|deallocate|purge|shutdown|reboot)(?:-|$)/)
      || (args.includes('s3') && args.includes('rm'))) return outage;
    return;
  }
  if (cluster) {
    if ((args.includes('scale') && zero) || (args.includes('patch') && has(/["']?replicas["']?\s*:\s*0\b/))
      || has(/^(?:delete|uninstall|drain)$/)
      || (prod && has(/^(?:restart|stop|pause)$/))) return outage;
  }
  if (container) {
    if (zero || (has(/^(?:scale|--scale)$/) && has(/=0$/)) || (args.includes('down') && has(/^(?:--volumes|-v)$/))
      || (has(/^(?:volume|system)$/) && has(/^(?:rm|prune)$/))
      || (prod && has(/^(?:stop|kill|down|restart|rm|pause)$/))) return outage;
  }
  if (service && (prod || has(/^(?:-H|--host(?:=|$))/))
    && (/kill/.test(cmd) || has(/^(?:stop|kill|disable|mask|restart|unload|bootout)$/))) return outage;
}

const options: Record<string, RegExp> = {
  sudo: /^(?:-[ughpCDTrt]|--user|--group|--host|--chdir)$/, env: /^(?:-[uC]|--unset|--chdir)$/,
  xargs: /^(?:-[aEILnPs]|--max-args|--max-procs|--replace)$/, timeout: /^(?:-[ks]|--signal|--kill-after)$/,
  command: /^$/, exec: /^-a$/, nohup: /^$/, time: /^-[fo]$/, nice: /^-n$/, doas: /^-[uC]$/,
};

function operation(words: string[], remote: boolean, depth: number, piped?: string): string | undefined {
  if (depth > maxDepth) return;
  let i = 0;
  while (i < words.length && /^(?:\w+=|(?:if|then|else|elif|while|do|!|\{)$)/.test(words[i])) i++;
  if (i === words.length) return;
  const cmd = words[i].slice(words[i].lastIndexOf('/') + 1);
  const prod = remote || words.some(word => production.test(word));
  const nested = (start: number) => operation(words.slice(start),
    remote || words.slice(0, start).some(word => production.test(word)), depth + 1, piped);
  if (Object.hasOwn(options, cmd)) {
    const first = operand(words, i + 1, options[cmd]);
    return nested(cmd === 'timeout' ? first + 1 : first);
  }
  if (cmd === 'ssh') {
    const host = operand(words, i + 1, /^-[BbcDEeFIiJLlmOopQRSWw]$/);
    // The SSH alias may hide a production host. Keep local development stops quiet.
    const start = words[host + 1] === '--' ? host + 2 : host + 1;
    if (!words[start] || words[start].startsWith('<<')) return shell(piped ?? '', depth + 1, true);
    if (/\s/.test(words[start])) return shell(words.slice(start).join(' '), depth + 1, true);
    return operation(words.slice(start), true, depth + 1, piped);
  }
  if (words.length === i + 2 && /^(?:--help|--version)$/.test(words[i + 1])) return;
  if (cmd.startsWith('mcp__')) return mcp(cmd, {});
  if (/^(?:rm|unlink|shred|srm|rmdir)$/.test(cmd)
    || (cmd === 'rip' && words.some(word => /^(?:-d|--decompose)$/.test(word)))) return deletion;
  if (cmd === 'find') {
    if (words.includes('-delete')) return deletion;
    const exec = words.findIndex(word => /^-(?:exec|ok)(?:dir)?$/.test(word));
    if (exec >= 0) return nested(exec + 1);
  }
  if (cmd === 'git') return git(words.slice(operand(words, i + 1, /^(?:-[Cc]|--git-dir|--work-tree|--namespace)$/)));
  if (/^(?:shutdown|reboot|halt|poweroff)$/.test(cmd)
    || (cmd === 'systemctl' && words.some(w => /^(?:poweroff|reboot|halt|kexec)$/.test(w)))) return shutdown;
  if (/^(?:mkfs(?:\..+)?|mkswap|blkdiscard|newfs|fdformat)$/.test(cmd)
    || (cmd === 'wipefs' && words.some(w => /^(?:-a|--all)$/.test(w)))
    || (cmd === 'diskutil' && words.some(w => /^(?:erase|partition)/i.test(w)))) return storage;
  if (cmd === 'dd') {
    for (const word of words) if (word.startsWith('of=')) return target(word.slice(3));
  }
  if (/^(?:tee|truncate|cp|mv|install)$/.test(cmd)) {
    for (let j = cmd === 'tee' || cmd === 'truncate' ? i + 1 : words.length - 1; j < words.length; j++) {
      const risk = target(words[j]);
      if (risk) return risk;
    }
    if (cmd === 'truncate') return deletion;
  }
  if (/^(?:dropdb|dropuser)$/.test(cmd)) return database;
  if (/^(?:psql|mysql|mariadb|sqlite3|sqlcmd|redis-cli|mongosh|drop|delete|truncate)$/i.test(cmd)) {
    return sql(words.join(' ')) ?? (piped ? sql(piped) : undefined);
  }
  if (/^(?:bash|sh|zsh|ksh|dash|fish|eval)$/.test(cmd)) {
    if (cmd === 'eval') return shell(words.slice(i + 1).join(' '), depth + 1, remote);
    const flag = words.findIndex(word => /^-[a-zA-Z]+$/.test(word) && word.includes('c'));
    const script = flag >= 0 ? words[flag + 1] : piped;
    if (script) return shell(script, depth + 1, remote || words.slice(0, i).some(word => production.test(word)));
  }
  if (/^(?:python[\d.]*|node|bun|deno|ruby|perl)$/.test(cmd)) {
    const flag = words.findIndex(word => /^(?:-[ce]|--eval|eval)$/.test(word));
    if (flag >= 0 && words[flag + 1]) return program(words[flag + 1], depth + 1, prod);
    if (piped) return program(piped, depth + 1, prod);
  }
  if (/^(?:docker|podman|kubectl|oc)$/.test(cmd) && words.includes('exec')) {
    const start = words.indexOf('exec') + 1;
    const separator = words.indexOf('--', start);
    if ((cmd === 'kubectl' || cmd === 'oc') && separator >= 0) return nested(separator + 1);
    return nested(operand(words, start, /^(?:-[uewcn]|--user|--env|--workdir|--container|--namespace)$/) + 1);
  }
  return infrastructure(cmd, words, i + 1, prod);
}

// Keep quoted operands together: searching the raw line for verbs would prompt on
// grep patterns, commit messages and examples. Each nested script has a depth cap.
function shell(text: string, depth = 0, remote = false): string | undefined {
  if (!text || depth > maxDepth) return;
  let words: string[] = [], word = '', quote = '', piped: string | undefined;
  let redirect: 'read' | 'write' | undefined;
  const operator = /&>>?|>>|>&|>\||<>|<&|[<>]/y;
  let noClosingParen = false;
  // A later deletion can have a stricter task restriction than the first critical action.
  let firstRisk: string | undefined;
  let here: { consumer: string[]; delimiter: string } | undefined;
  for (let i = 0; i <= text.length; i++) {
    const ch = text[i] ?? '\n';
    if (i < text.length) {
      if (ch === '\\' && quote !== "'") {
        const next = text[++i];
        if (next && next !== '\n') word += next;
        continue;
      }
      if (quote !== "'" && (ch === '`' || (!noClosingParen && ch === '$' && text[i + 1] === '('))) {
        const start = i + (ch === '`' ? 1 : 2);
        const end = text.indexOf(ch === '`' ? '`' : ')', start);
        if (end < 0 && ch === '$') noClosingParen = true;
        if (end !== -1) {
          const risk = shell(text.slice(start, end), depth + 1, remote);
          if (risk === deletion) return risk;
          firstRisk ??= risk;
          i = end;
          continue;
        }
      }
      if (quote) {
        if (ch === quote) quote = '';
        else word += ch;
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; continue; }
      if (!word && ch === '#') {
        const newline = text.indexOf('\n', i);
        i = newline < 0 ? text.length - 1 : newline - 1;
        continue;
      }
      // Keep heredoc delimiters intact and let process substitutions open a nested command.
      if (ch === '<' && (text[i + 1] === '<' || text[i - 1] === '<')) { word += ch; continue; }
      if (!/[\s;&|()<>]/.test(ch)) { word += ch; continue; }
    }
    operator.lastIndex = i;
    const op = (ch === '<' || ch === '>' || ch === '&') && text[i + 1] !== '(' ? operator.exec(text)?.[0] : undefined;
    if (word) {
      if (redirect) {
        if (redirect === 'write') {
          firstRisk ??= target(word);
        }
        redirect = undefined;
      } else if (!op || ch === '&' || !/^\d+$/.test(word)) words.push(word);
      word = '';
    }
    if (op) {
      redirect = op === '<' || op === '<&' ? 'read' : 'write';
      i += op.length - 1;
      continue;
    }
    if (!/[\n;&|()]/.test(ch)) continue;
    // The consumer can precede a pipeline; its input starts after the whole command line.
    const index = words.findIndex(w => /^<<[^<]/.test(w) || w === '<<');
    if (index >= 0) {
      const delimiter = words[index].replace(/^<<-?/, '') || words[index + 1];
      if (delimiter) here = { consumer: words, delimiter };
    }
    if (here && ch === '\n' && i < text.length) {
      const end = text.indexOf(`\n${here.delimiter}`, i);
      const body = text.slice(i + 1, end < 0 ? text.length : end + 1);
      const risk = operation(here.consumer, remote, depth, body);
      if (risk === deletion) return risk;
      firstRisk ??= risk;
      i = end < 0 ? text.length : end + here.delimiter.length;
      here = undefined;
    }
    const risk = operation(words, remote, depth, piped);
    if (risk === deletion) return risk;
    firstRisk ??= risk;
    piped = ch === '|' && /^(?:echo|printf)$/.test(words[0]) ? words.slice(1).join(' ') : undefined;
    words = [];
    redirect = undefined;
  }
  return firstRisk;
}

function program(code: string, depth = 0, prod = false): string | undefined {
  if (depth > maxDepth) return;
  let firstRisk: string | undefined;
  const magic = /^[ \t]*%%(?:bash|sh|zsh)\b[^\n]*\n/.exec(code);
  if (magic) return shell(code.slice(magic[0].length), depth + 1, prod);
  // Consume complete literals so a quoted example does not become another call.
  const tokens = /#[^\n]*|\/\/[^\n]*|["'`]|^[ \t]*![^\n]+|\b(?:Bun\.file\([^()]*\)\.delete|Bun\.\$|os\.remove|Deno\.remove(?:Sync)?|[\w-]+)/gm;
  const invoke = /\s*(\(|:|=|(?=`))\s*(?:\[\s*)?/y;
  const literal = /"((?:\\[\s\S]|[^"\\])*)"|'((?:\\[\s\S]|[^'\\])*)'|`((?:\\[\s\S]|[^`\\])*)`/y;
  const comma = /\s*,\s*(?:\[\s*)?/y;
  for (let match; (match = tokens.exec(code));) {
    const call = match[0];
    if (call.startsWith('#') || call.startsWith('//')) continue;
    if (/^[ \t]*!/.test(call)) {
      const risk = shell(call.slice(call.indexOf('!') + 1), depth + 1, prod);
      if (risk === deletion) return risk;
      firstRisk ??= risk;
      continue;
    }
    if (/^["'`]/.test(call)) {
      literal.lastIndex = match.index;
      if (!literal.test(code)) break;
      tokens.lastIndex = literal.lastIndex;
      continue;
    }
    invoke.lastIndex = tokens.lastIndex;
    const opener = invoke.exec(code);
    if (!opener) continue;
    if (opener[1] === '(') {
      if (/^(?:rm|rmSync|unlink|unlinkSync|rmdir|rmdirSync|rmtree|os\.remove|Deno\.remove(?:Sync)?)$/.test(call)
        || call.startsWith('Bun.file(')) return deletion;
      if (call.startsWith('mcp__')) {
        const risk = mcp(call, {});
        if (risk === deletion) return risk;
        firstRisk ??= risk;
      }
    }
    if (!/^(?:sh|Bun\.\$|exec(?:Sync|FileSync|File)?|spawn(?:Sync)?|system|popen|run|Popen|call|check_call|check_output|query|execute|write(?:FileSync|File)?|open|command)$/.test(call)) continue;
    literal.lastIndex = invoke.lastIndex;
    const first = literal.exec(code);
    if (!first) continue;
    tokens.lastIndex = literal.lastIndex;
    const value = first[1] ?? first[2] ?? first[3];
    if (/^(?:query|execute)/.test(call)) {
      firstRisk ??= sql(value);
      continue;
    }
    const argv = [value];
    while (true) {
      comma.lastIndex = tokens.lastIndex;
      if (!comma.test(code)) break;
      literal.lastIndex = comma.lastIndex;
      const next = literal.exec(code);
      if (!next) break;
      argv.push(next[1] ?? next[2] ?? next[3]);
      tokens.lastIndex = literal.lastIndex;
    }
    const risk = /^(?:write|open)/.test(call)
      ? (!call.startsWith('open') || /[wax+]/.test(argv[1] ?? '')) && target(value)
      : argv.length > 1 ? operation(argv, prod, depth + 1) : shell(value, depth + 1, prod);
    if (risk === deletion) return risk;
    if (risk) firstRisk ??= risk;
  }
  return firstRisk;
}

// Share the parsed targets with the prompt; file contents do not belong in a confirmation.
export function* editTargets(input: Record<string, unknown>): Generator<{ path: string; remove: boolean }> {
  if (Array.isArray(input.edits)) {
    for (const edit of input.edits) {
      if (!edit || typeof edit !== 'object') continue;
      if (edit.op === 'delete') yield { path: String(input.path ?? edit.path ?? ''), remove: true };
      if (typeof edit.rename === 'string') yield { path: edit.rename, remove: false };
    }
  }
  const patch = input.input ?? input.patch;
  if (typeof patch !== 'string') return;
  const header = /^(?:@@:open|[ \t]*\*\*\* (Add File|Update File|Delete File|Move to):)[ \t]+(.+)$/gm;
  for (const match of patch.matchAll(header)) {
    yield { path: match[2].trim(), remove: match[1] === 'Delete File' };
  }
}

export function critical(tool: string, input: Record<string, unknown>): string | undefined {
  const name = tool.toLowerCase();
  if (name === 'bash' && typeof input.command === 'string') return shell(input.command);
  if (name === 'eval' && typeof input.code === 'string') return program(input.code);
  if (name.startsWith('mcp__')) return mcp(tool, input);
  if (name !== 'write' && name !== 'edit' && name !== 'apply_patch' && name !== 'ast_edit') return;
  let editRisk: string | undefined;
  if (name === 'edit' || name === 'apply_patch') {
    for (const edit of editTargets(input)) {
      if (edit.remove) return deletion;
      editRisk ??= target(edit.path);
    }
  }
  if (typeof input.path === 'string') {
    if (/^proc:\/\/[^/]+\/stdin$/.test(input.path) && typeof input.content === 'string') {
      return shell(input.content) ?? sql(input.content) ?? program(input.content);
    }
    const risk = target(input.path);
    if (risk) return risk;
  }
  if (Array.isArray(input.paths)) {
    for (const path of input.paths) {
      if (typeof path !== 'string') continue;
      const risk = target(path);
      if (risk) return risk;
    }
  }
  return editRisk;
}
