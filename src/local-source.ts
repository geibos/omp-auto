import { lstatSync, realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve, sep } from 'node:path';
import type { ExtensionAPI, FinalToolCallEvent } from '@oh-my-pi/pi-coding-agent';

// Narrower than a host read tier: no URLs, archive members, links, executable handlers or hidden files.
export function sourceRoot(cwd: string): string | undefined {
  try { return realpathSync(cwd); } catch { return; }
}

export function localSource(cwd: string, root: string, event: FinalToolCallEvent, registry?: Pick<ExtensionAPI, 'getAllTools'>): boolean {
  if (event.toolName !== 'read' || event.parentToolCallId || event.masked !== false || !registry || !isAbsolute(cwd)) return false;
  const {input} = event;
  if (typeof input.path !== 'string' || input.path.length > 1024 ||
      Object.keys(input).some(key => key !== 'path' && key !== 'i')) return false;
  const path = input.path.replace(/:\d+(?:-\d+)?$/u, '');
  if (/^www\./iu.test(path)) return false;
  if (!/^[\w./-]+\.(?:[cm]?[jt]sx?|go|rs|py|java|kt|swift|c|cpp|h|hpp|css|vue|svelte)$/iu.test(path) ||
      /(?:^|\/)\.|\/\//u.test(path)) return false;
  const file = resolve(cwd,path);
  const rel = relative(cwd,file);
  if (!rel || rel === '..' || rel.startsWith(`..${sep}`) || isAbsolute(rel)) return false;
  if (/secret|credential|password|private|token|auth|config|settings|keyring|customer|vendor|node_modules/iu.test(rel)) return false;
  if (!registry.getAllTools().some(t => t.name === 'read' && t.sourceInfo?.source === 'builtin' &&
      t.sourceInfo.path === '<builtin:read>')) return false;
  try {
    // OMP prefers a literal filename over a line selector, including a dangling symlink.
    if (path !== input.path && lstatSync(resolve(cwd,input.path), {throwIfNoEntry:false})) return false;
    const stat = lstatSync(file);
    // macOS resolves /var to /private/var. Pin the workspace itself, not links inside it.
    return stat.isFile() && stat.nlink === 1 && realpathSync(file) === resolve(root,rel);
  } catch { return false; }
}
