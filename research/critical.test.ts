import assert from 'node:assert/strict';
import { test } from 'node:test';
import { critical } from '../src/critical.ts';

// All commands and snippets below are data. Never pass them to a shell or evaluator.
function asks(tool: string, input: Record<string, unknown>) {
  const reason = critical(tool, input);
  assert.ok(reason && /[а-яё]/i.test(reason), `${tool}: ${JSON.stringify(input).slice(0, 100)}`);
  assert.doesNotMatch(reason, /private-target/);
}

test('deletion in compound commands, wrappers, substitutions and nested scripts', () => {
  for (const command of [
    'rm private-target', 'unlink -- private-target', '/bin/rm -r -f -- "private-target"',
    'make check && sudo -u deploy env X=ok /usr/bin/unlink file',
    'cd work || exit 1; if test -d cache; then rm -rf cache; fi',
    'find . -name "*.tmp" -delete', 'find . -type f -exec rm {} \\;',
    'git ls-files -z | xargs -0 -n 10 rm -f', 'echo "$(rm file)"', 'echo `unlink file`',
    'bash -lc \'cd app; /bin/rm -rf data\'', 'ssh -p 2222 host "sudo sh -c \'rm file\'"',
    'docker exec -i local sh -ec "unlink file"', 'kubectl exec pod -- rm file',
    'docker exec app rm -rf -- /data', 'kubectl exec pod -- rm -f -- target',
    'python3 -c \'import shutil; shutil.rmtree("data")\'',
    'node -e \'require("fs").unlinkSync("file")\'', 'printf "rm file" | bash',
    'rip --decompose', 'python3 - <<PY\nimport os\nos.remove("file")\nPY',
  ]) asks('bash', { command });
});

test('destructive git flags and refspecs, not routine git changes or previews', () => {
  for (const command of [
    'git -C repo reset --hard HEAD~1', 'git clean -xdf', 'git clean -d -f', 'git restore .',
    'git checkout -- src/file', 'git checkout -f other', 'git switch --discard-changes main',
    'git branch -D old', 'git stash clear', 'git stash drop stash@{1}', 'git push --force-with-lease',
    'git push -uf origin main', 'git push origin +HEAD:main', 'git push origin :old',
  ]) asks('bash', { command });
  for (const command of [
    'git clean -ndf', 'git clean --dry-run -f', 'git reset HEAD file', 'git restore --staged .',
    'git checkout main', 'git switch -c work', 'git push -u origin work', 'git push --dry-run --force',
    'git log --grep="git reset --hard"', 'git diff -- rm', 'git status --short',
  ]) assert.equal(critical('bash', { command }), undefined, command);
});

test('raw device writes, system files, database loss and host shutdown', () => {
  for (const command of [
    'dd bs=1M if=image of=/dev/sda', 'cat image >/dev/rdisk2', 'sudo tee /dev/nvme0n1',
    'mkfs.ext4 /dev/vdb', 'diskutil eraseDisk APFS data /dev/disk1', 'wipefs -a /dev/sdc',
    'cat key >> "$HOME/.ssh/authorized_keys"', 'sudo cp new /etc/sudoers',
    'psql -d app -c "DROP SCHEMA public CASCADE"', 'mysql -e "TRUNCATE TABLE users"',
    'echo "DROP DATABASE app" | psql', 'psql <<SQL\nTRUNCATE users;\nSQL',
    'sqlite3 file.db "drop table users"', 'redis-cli FLUSHALL', 'shutdown -h now',
    'ssh host sudo /sbin/reboot', 'sudo systemctl poweroff',
  ]) asks('bash', { command });
});

test('production context follows the remote operation, including flags and zero replicas', () => {
  for (const command of [
    'ssh -i key app@prod-01 "sudo systemctl stop web"',
    'ssh host systemctl stop web', 'ssh host "docker compose down"',
    "ssh prod <<'EOF' | tee log\nsystemctl stop api\nEOF",
    'ssh -p 22 host sudo bash -ceu "systemctl stop web"',
    'ssh host -- sudo systemctl stop web', 'ssh host <<EOF\nsystemctl stop web\nEOF',
    'ssh user@production.example.org docker compose -f live.yml down',
    'ssh prod \'docker stop api\'', 'systemctl --user restart api-prod.service',
    'docker --context prod container kill app', 'docker compose -p production stop app',
    'docker service scale api=0', 'kubectl --context prod -n web delete deployment/api',
    'kubectl -n prod rollout restart deployment/api', 'kubectl scale deployment app --replicas 0',
    'kubectl --context=prod scale --replicas=0 deployment/api', 'docker compose down -v',
    'terraform -chdir=infra destroy -auto-approve', 'tofu apply -destroy', 'pulumi destroy',
    'aws --region eu-west-1 ec2 terminate-instances --instance-ids i-123',
    'aws ecs update-service --service web --desired-count 0', 'gcloud compute instances delete vm',
    'az group delete -n app', 'helm uninstall app -n prod',
    'aws s3 rm s3://bucket --recursive', 'docker service update --replicas 0 app',
    'kubectl patch deployment api -p \'{"spec":{"replicas":0}}\'',
  ]) asks('bash', { command });
});

test('routine builds, reads, local stops and literal examples do not prompt', () => {
  for (const command of [
    'npm run build && npm test', 'go test ./... | tee result.log', 'just check', 'cargo clean',
    'docker run --rm image', 'docker compose down', 'systemctl stop local-test',
    'ssh prod "systemctl status app && docker logs --tail 100 api"',
    'ssh prod "journalctl -u app | grep stop"', 'kubectl --context prod get pods -n app',
    'ssh host -- sudo systemctl status web', 'ssh host "docker ps --format \'{{.Names}}\'"',
    'kubectl logs deploy/api -n prod | rg "restart|stop"', 'kubectl scale deploy/api --replicas=2',
    'terraform plan -destroy', 'aws ec2 describe-instances --profile prod',
    'cat /etc/passwd', 'dd if=/dev/disk0 of=backup', 'printf x >/dev/null',
    'echo "rm -rf /; reboot"', 'rg -n "DROP TABLE|TRUNCATE"', 'grep -e rm file',
    'printf "%s" \'$(rm file)\'', 'echo ok # sudo shutdown -h now', 'psql -c "select count(*) from users"',
    'ssh prod hostname; docker stop local-test',
    "bash -lc 'ssh prod hostname; docker stop local-test'",
    "cat <<'EOF' | tee log\nrm file\nEOF",
    'rip path', 'rip --unbury path', 'kubectl --context prod get deployment stop',
    'ssh prod "docker logs stop"', 'docker compose -f prod.yml ps',
    'cat <<\'EOF\'\nrm file\nEOF', 'git clean --help', 'shutdown --help',
  ]) assert.equal(critical('bash', { command }), undefined, command);
});

test('Eval: actual calls, not read-only operations or strings describing commands', () => {
  for (const code of [
    'await sh`rm private-target`', 'await sh("ssh prod sudo systemctl stop api")',
    'await tool.bash({command: "git reset --hard"})', 'await fs.promises.rm(path, { recursive: true })',
    'require("node:fs").unlinkSync(path)', 'Bun.file(path).delete()', 'os.remove(path)',
    'Path(path).unlink()', 'shutil.rmtree(root)', 'subprocess.run(["rm", "-rf", path])',
    'await db.query("DROP TABLE users")', 'await write("/etc/passwd", data)',
    'subprocess.run(["git", "reset", "--hard"])', 'spawn("git", ["clean", "-fd"])',
    'open("/etc/shadow", "w")', 'await Bun.$`rm file`',
    '!rm file', '%%bash\ncd work\nrm file', 'await tool.mcp__jira_delete_issue({id: 3})',
  ]) asks('eval', { code });
  for (const code of [
    'await sh("kubectl -n prod get pods")', 'print("rm file")', 'const doc = "git reset --hard"',
    'const text = await read("/etc/passwd")', 'cache.delete(key)', 'await write("test.txt", "rm file")',
    'open("/etc/passwd", "r")', 'print("os.remove(path)")', '// fs.unlinkSync(name)',
  ]) assert.equal(critical('eval', { code }), undefined, code);
});

test('tool-name actions and executable MCP inputs, not search terms or descriptions', () => {
  asks('mcp__cloud_delete_database', {});
  asks('bash', { command: 'mcp__jira_delete_issue --key DEMO-1' });
  assert.equal(critical('bash', { command: 'mcp__jira_delete_issue --help' }), undefined);
  assert.equal(critical('eval', { code: 'print("tool.mcp__jira_delete_issue({})")' }), undefined);
  asks('mcp__admin__destroyStack', {});
  asks('mcp__files_unlink', { path: 'private-target' });
  asks('mcp__files_remove_file', { path: 'private-target' });
  asks('mcp__k8s_scale_deployment', { replicas: 0 });
  assert.equal(critical('mcp__k8s_scale_deployment', { replicas: 3 }), undefined);
  asks('mcp__compute_stop_instances', { environment: 'prod' });
  asks('mcp__postgres_execute_sql', { query: 'DROP TABLE users' });
  asks('mcp__remote_run_command', { command: 'rm file' });
  assert.equal(critical('mcp__jira_search', { query: 'DROP TABLE' }), undefined);
  assert.equal(critical('mcp__cloud_list_instances', { environment: 'prod' }), undefined);
  assert.equal(critical('read', { path: '/etc/shadow' }), undefined);
});

test('file tools inspect destinations; only process input is treated as executable data', () => {
  for (const path of ['~/.ssh/id_ed25519', '/home/u/.ssh/authorized_keys', '~/.aws/credentials',
    '/etc/passwd', '/private/etc/sudoers', '/dev/sda', '/etc/ssh/sshd_config']) {
    asks('write', { path, content: 'data' });
    asks('edit', { path, edits: [] });
  }
  asks('edit', { input: '@@:open note\n@@:find\nx\n@@:rep\ny\n@@:open /etc/passwd\n@@:find\nx\n@@:rep\ny' });
  asks('edit', { paths: ['note', '/etc/passwd'] });
  asks('edit', { path: 'obsolete.txt', edits: [{ op: 'delete' }] });
  asks('edit', { path: 'ordinary', edits: [{ op: 'update', rename: '/etc/sudoers' }] });
  asks('edit', { input: '*** Begin Patch\n*** Delete File: obsolete.txt\n*** End Patch' });
  asks('apply_patch', { input: '*** Begin Patch\n*** Update File: /etc/hosts\n*** End Patch' });
  assert.equal(critical('edit', { input: '*** Begin Patch\n*** Add File: demo\n+*** Delete File: example\n*** End Patch' }), undefined);
  assert.equal(critical('edit', { paths: ['report', 'doc'], content: 'rm file' }), undefined);
  asks('write', { path: 'proc://12/stdin', content: 'rm private-target\n' });
  asks('write', { path: 'proc://12/stdin', content: 'DROP DATABASE app;\n' });
  asks('write', { path: 'proc://12/stdin', content: 'os.unlink(path)\n' });
  assert.equal(critical('write', { path: 'proc://12/stdin', content: 'status\n' }), undefined);
  assert.equal(critical('write', { path: 'notes.txt', content: 'rm file\nDROP TABLE users;' }), undefined);
  assert.equal(critical('edit', { path: 'test.ts', edits: [{ content: 'reboot' }] }), undefined);
  assert.equal(critical('edit', { input: '@@:open test.ts\n@@:find\na\n@@:rep\nrm file' }), undefined);
});

test('long inputs: no prefix-only preview, no joining actions across unrelated commands', () => {
  const safe = 'ssh prod hostname; echo "rm file"; '.repeat(3000);
  assert.equal(critical('bash', { command: `${safe}docker stop local` }), undefined);
  asks('bash', { command: `${safe}rm file;${safe}` });
  asks('bash', { command: `printf '%s' '${'x'.repeat(180_000)}' && git reset --hard` });
  asks('eval', { code: `const x = '${'x'.repeat(180_000)}'; await sh('unlink file')` });
});
